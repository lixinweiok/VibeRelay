import { randomBytes } from "node:crypto";
import type { Client } from "@libsql/client";

import { audit } from "./db.js";

export type LicenseTier = "free" | "pro";
export type LicenseSource = "android" | "ios";

export type Entitlement = {
  tier: LicenseTier;
  status: "active" | "expired" | "none";
  features: {
    remoteControl: boolean;
    botNotify: boolean;
  };
  maxDevices: number;
  expiresAt: string | null;
};

export const FREE_MAX_DEVICES = 1;
export const PRO_MAX_DEVICES = 3;

export function entitlementFromRow(row: {
  tier?: string | null;
  status?: string | null;
  expiresAt?: string | null;
}): Entitlement {
  const tier: LicenseTier = row.tier === "pro" ? "pro" : "free";
  const active = tier === "pro" && row.status === "active" && !isExpired(row.expiresAt ?? null);
  return {
    tier: active ? "pro" : "free",
    status: active ? "active" : tier === "pro" ? "expired" : "none",
    features: {
      remoteControl: active,
      botNotify: active,
    },
    maxDevices: active ? PRO_MAX_DEVICES : FREE_MAX_DEVICES,
    expiresAt: active ? (row.expiresAt ?? null) : null,
  };
}

function isExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  return Date.parse(expiresAt) < Date.now();
}

function newCode(): string {
  // 20 位大写字母数字，去掉易混淆字符，前缀区分渠道
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(20);
  let code = "";
  for (let i = 0; i < 20; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `VC-${code}`;
}

export async function generateLicenses(
  db: Client,
  options: { count: number; days: number; tier: LicenseTier; source: LicenseSource; note?: string },
): Promise<string[]> {
  const codes: string[] = [];
  const now = new Date().toISOString();
  for (let i = 0; i < options.count; i += 1) {
    const code = newCode();
    await db.execute({
      sql: "INSERT INTO licenses (code, tier, source, status, days, note, created_at) VALUES (?, ?, ?, 'unused', ?, ?, ?)",
      args: [code, options.tier, options.source, options.days, options.note ?? null, now],
    });
    codes.push(code);
  }
  return codes;
}

export async function listLicenses(
  db: Client,
  limit = 100,
): Promise<Array<Record<string, unknown>>> {
  const result = await db.execute({
    sql: "SELECT * FROM licenses ORDER BY id DESC LIMIT ?",
    args: [limit],
  });
  return result.rows.map((row) => ({ ...row }));
}

/** 激活卡密：绑定第一台电脑（主绑定），并登记手机 -> 电脑绑定。 */
export async function activateLicense(db: Client, input: {
  code: string;
  deviceId: string;
  fingerprint: string;
  clientName?: string;
}): Promise<{ ok: boolean; error?: string; entitlement?: Entitlement }> {
  const code = input.code.trim().toUpperCase();
  const found = await db.execute({
    sql: "SELECT * FROM licenses WHERE code = ?",
    args: [code],
  });
  const license = found.rows[0] as unknown as
    | { code: string; tier: string; status: string; days: number; expires_at: string | null; bound_fingerprint: string | null }
    | undefined;
  if (!license) {
    return { ok: false, error: "卡密不存在" };
  }
  if (license.status === "revoked") {
    return { ok: false, error: "卡密已撤销" };
  }
  if (license.status === "active") {
    if (license.bound_fingerprint && license.bound_fingerprint !== input.fingerprint) {
      return { ok: false, error: "卡密已绑定其他电脑" };
    }
    // 同一台电脑重复激活（换手机 / 重装后恢复）：授权跟随电脑指纹，
    // 直接返回该电脑当前授权状态，不重复叠加天数。
    const active = !isExpired(license.expires_at ?? null);
    await audit(db, {
      action: "license.re-activated",
      licenseCode: code,
      deviceId: input.deviceId,
      fingerprint: input.fingerprint,
      detail: "same computer, entitlement restored",
    });
    return {
      ok: true,
      entitlement: entitlementFromRow({
        tier: license.tier,
        status: active ? "active" : "expired",
        expiresAt: active ? license.expires_at : null,
      }),
    };
  }

  const now = new Date();
  // 续费叠加：到期时间 = max(现在, 该电脑当前专业版剩余到期时间) + 新卡天数。
  // 已激活过的卡密仍是一次性的，续费必须使用新的卡密。
  const expiresAt = new Date(
    Math.max(
      now.getTime(),
      Date.parse(await latestProExpiryForFingerprint(db, input.fingerprint)) || 0,
    ) +
      license.days * 24 * 60 * 60 * 1000,
  ).toISOString();
  const bound = await countBindingsForDevice(db, input.deviceId);
  const maxDevices = license.tier === "pro" ? PRO_MAX_DEVICES : FREE_MAX_DEVICES;
  if (bound >= maxDevices) {
    return { ok: false, error: `当前设备已达到 ${maxDevices} 台电脑绑定上限` };
  }

  await db.execute({
    sql: "UPDATE licenses SET status = 'active', expires_at = ?, bound_fingerprint = ?, activated_at = ? WHERE code = ?",
    args: [expiresAt, input.fingerprint, now.toISOString(), code],
  });
  await upsertBinding(db, {
    deviceId: input.deviceId,
    fingerprint: input.fingerprint,
    clientName: input.clientName,
    tier: license.tier as LicenseTier,
    expiresAt,
  });
  await audit(db, {
    action: "license.activated",
    licenseCode: code,
    deviceId: input.deviceId,
    fingerprint: input.fingerprint,
    detail: `tier=${license.tier} days=${license.days}`,
  });
  return {
    ok: true,
    entitlement: entitlementFromRow({
      tier: license.tier,
      status: "active",
      expiresAt,
    }),
  };
}

async function countBindingsForDevice(db: Client, deviceId: string): Promise<number> {
  const result = await db.execute({
    sql: "SELECT COUNT(*) AS n FROM bindings WHERE device_id = ?",
    args: [deviceId],
  });
  return Number(result.rows[0]?.n ?? 0);
}

/** 该电脑（指纹）激活过的卡密中最晚到期时间（用于续费叠加）。 */
export async function latestProExpiryForFingerprint(db: Client, fingerprint: string): Promise<string> {
  const result = await db.execute({
    sql: "SELECT MAX(expires_at) AS expiresAt FROM licenses WHERE status = 'active' AND bound_fingerprint = ?",
    args: [fingerprint],
  });
  const row = result.rows[0] as unknown as { expiresAt: string } | undefined;
  return row?.expiresAt ?? "";
}

async function upsertBinding(db: Client, input: {
  deviceId: string;
  fingerprint: string;
  clientName?: string;
  tier: LicenseTier;
  expiresAt: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  await db.execute({
    sql: `
      INSERT INTO bindings (device_id, fingerprint, client_name, tier, expires_at, bound_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id, fingerprint) DO UPDATE SET
        tier = excluded.tier,
        expires_at = excluded.expires_at,
        client_name = excluded.client_name,
        last_seen_at = excluded.last_seen_at
    `,
    args: [
      input.deviceId,
      input.fingerprint,
      input.clientName ?? null,
      input.tier,
      input.expiresAt,
      now,
      now,
    ],
  });
}

/** 手机端查询：已绑定电脑数 + 当前可用配额。 */
export async function deviceQuota(db: Client, deviceId: string): Promise<{
  deviceId: string;
  boundCount: number;
  maxDevices: number;
  tier: LicenseTier;
  canBindMore: boolean;
  bindings: Array<{ fingerprint: string; clientName: string | null; tier: string; expiresAt: string | null; boundAt: string }>;
}> {
  const bound = await db.execute({
    sql: "SELECT fingerprint, client_name AS clientName, tier, expires_at AS expiresAt, bound_at AS boundAt FROM bindings WHERE device_id = ? ORDER BY bound_at DESC",
    args: [deviceId],
  });
  const bindings = bound.rows.map((row) => ({
    fingerprint: String(row.fingerprint),
    clientName: (row.clientName as string | null) ?? null,
    tier: String(row.tier),
    expiresAt: (row.expiresAt as string | null) ?? null,
    boundAt: String(row.boundAt),
  }));
  const tier: LicenseTier = bindings.some((b) => b.tier === "pro" && !isExpired(b.expiresAt ?? null))
    ? "pro"
    : "free";
  const maxDevices = tier === "pro" ? PRO_MAX_DEVICES : FREE_MAX_DEVICES;
  return {
    deviceId,
    boundCount: bindings.length,
    maxDevices,
    tier,
    canBindMore: bindings.length < maxDevices,
    bindings,
  };
}

/** 手机端绑定一台新电脑（免费额度或专业额度内）。 */
export async function bindDevice(db: Client, input: {
  deviceId: string;
  fingerprint: string;
  clientName?: string;
}): Promise<{ ok: boolean; error?: string; quota?: Awaited<ReturnType<typeof deviceQuota>> }> {
  // 同一台手机重新配对同一台电脑时，bindings 里已有 (device_id, fingerprint)
  // 组合，upsert 只会更新不会新增，不应触发配额拦截；只有绑定新电脑才检查配额。
  const existing = await db.execute({
    sql: "SELECT 1 FROM bindings WHERE device_id = ? AND fingerprint = ? LIMIT 1",
    args: [input.deviceId, input.fingerprint],
  });
  const quota = await deviceQuota(db, input.deviceId);
  if (existing.rows.length === 0 && !quota.canBindMore) {
    return { ok: false, error: "已达到电脑绑定上限，请升级专业版" };
  }
  let expiresAt: string | null = null;
  const computerExpiry = (await latestProExpiryForFingerprint(db, input.fingerprint)) || null;
  const computerTier: LicenseTier = computerExpiry && !isExpired(computerExpiry) ? "pro" : "free";
  expiresAt = computerExpiry;
  await upsertBinding(db, {
    deviceId: input.deviceId,
    fingerprint: input.fingerprint,
    clientName: input.clientName,
    tier: computerTier,
    expiresAt,
  });
  await audit(db, {
    action: "device.bound",
    deviceId: input.deviceId,
    fingerprint: input.fingerprint,
    detail: `tier=${quota.tier}`,
  });
  return { ok: true, quota: await deviceQuota(db, input.deviceId) };
}

/** 电脑端校验：这台电脑的授权状态（远程/机器人功能开关）。授权跟随电脑指纹。 */
export async function validateFingerprint(
  db: Client,
  fingerprint: string,
): Promise<Entitlement> {
  const found = await db.execute({
    sql: "SELECT MAX(expires_at) AS expiresAt FROM licenses WHERE status = 'active' AND bound_fingerprint = ?",
    args: [fingerprint],
  });
  const row = found.rows[0] as unknown as
    | { expiresAt: string | null }
    | undefined;
  const expiresAt = row?.expiresAt ?? null;
  if (!expiresAt) {
    // 没有有效授权：若该电脑曾激活过专业版（已撤销/已过期），
    // 返回 expired 以便客户端区分"从未付费"与"已失效"。
    const ever = await db.execute({
      sql: "SELECT 1 FROM licenses WHERE bound_fingerprint = ? AND tier = 'pro' LIMIT 1",
      args: [fingerprint],
    });
    if (ever.rows.length > 0) {
      return entitlementFromRow({ tier: "pro", status: "expired", expiresAt: null });
    }
    return entitlementFromRow({ tier: "free", status: "none", expiresAt: null });
  }
  const active = !isExpired(expiresAt);
  return entitlementFromRow({
    tier: "pro",
    status: active ? "active" : "expired",
    expiresAt: active ? expiresAt : null,
  });
}

/** 自助解绑：手机解绑某台电脑，或电脑换绑。 */
export async function unbindDevice(db: Client, input: {
  deviceId: string;
  fingerprint: string;
}): Promise<{ ok: boolean; error?: string }> {
  const result = await db.execute({
    sql: "DELETE FROM bindings WHERE device_id = ? AND fingerprint = ?",
    args: [input.deviceId, input.fingerprint],
  });
  if (Number(result.rowsAffected) === 0) {
    return { ok: false, error: "未找到该绑定" };
  }
  await audit(db, {
    action: "device.unbound",
    deviceId: input.deviceId,
    fingerprint: input.fingerprint,
  });
  return { ok: true };
}

export async function revokeLicense(db: Client, code: string): Promise<{ ok: boolean; error?: string }> {
  const upperCode = code.trim().toUpperCase();
  const result = await db.execute({
    sql: "UPDATE licenses SET status = 'revoked', revoked_at = ? WHERE code = ? AND status != 'revoked'",
    args: [new Date().toISOString(), upperCode],
  });
  if (Number(result.rowsAffected) === 0) {
    return { ok: false, error: "卡密不存在或已撤销" };
  }
  // 级联失效：主绑定电脑 + 同一手机绑定的其他电脑
  const lic = await db.execute({
    sql: "SELECT bound_fingerprint AS fp FROM licenses WHERE code = ?",
    args: [upperCode],
  });
  const fp = (lic.rows[0] as unknown as { fp: string | null } | undefined)?.fp;
  if (fp) {
    await db.execute({
      sql: `UPDATE bindings SET expires_at = ?
            WHERE fingerprint = ?
               OR device_id IN (SELECT device_id FROM bindings WHERE fingerprint = ?)`,
      args: [new Date(Date.now() - 1000).toISOString(), fp, fp],
    });
  }
  await audit(db, { action: "license.revoked", licenseCode: upperCode });
  return { ok: true };
}
