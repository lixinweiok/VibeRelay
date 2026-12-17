import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { deepseekRemoteDataPath } from "./paths.js";
import { relayDebugLog } from "./debug-log.js";

export type LicenseTier = "free" | "pro";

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

export type LicenseAction = "remote_control" | "bot_notify";

export class LicenseRequiredError extends Error {
  readonly code = "pro_required";
  readonly action: LicenseAction;

  constructor(action: LicenseAction) {
    super("专业版功能，请先升级订阅。");
    this.name = "LicenseRequiredError";
    this.action = action;
  }
}

export class LicenseServiceError extends Error {
  readonly code = "license_service_unavailable";

  constructor(message: string) {
    super(message);
    this.name = "LicenseServiceError";
  }
}

const FREE_ENTITLEMENT: Entitlement = {
  tier: "free",
  status: "none",
  features: { remoteControl: false, botNotify: false },
  maxDevices: 1,
  expiresAt: null,
};

function licenseServerBaseUrl(): string {
  return process.env.LICENSE_SERVER_URL?.trim() || "http://127.0.0.1:18888";
}

let fingerprintPromise: Promise<string> | undefined;

/** 机器指纹：由服务端身份私钥派生，稳定且唯一。 */
export async function getMachineFingerprint(): Promise<string> {
  if (!fingerprintPromise) {
    fingerprintPromise = (async () => {
      const path = deepseekRemoteDataPath("server-identity-key");
      let identity: string;
      try {
        identity = (await readFile(path, "utf8")).trim();
      } catch {
        identity = `missing-${Date.now()}`;
      }
      return createHash("sha256").update(identity).digest("hex").slice(0, 32);
    })();
  }
  return fingerprintPromise;
}

let cachedEntitlement: Entitlement | undefined;
let cachedAt = 0;
const CACHE_TTL_MS = 5 * 60 * 1000;

function isCachedFresh(): boolean {
  return Boolean(cachedEntitlement) && Date.now() - cachedAt < CACHE_TTL_MS;
}

export async function refreshEntitlement(): Promise<Entitlement> {
  const fingerprint = await getMachineFingerprint();
  const base = licenseServerBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1/licenses/validate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fingerprint }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    relayDebugLog("license.validate_transport_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    throw new LicenseServiceError("无法连接授权服务，请稍后重试。");
  }
  if (!response.ok) {
    relayDebugLog("license.validate_rejected", { status: response.status });
    throw new LicenseServiceError("授权服务返回异常，请稍后重试。");
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new LicenseServiceError("授权服务返回无法解析，请稍后重试。");
  }
  const entitlement = normalizeEntitlement(body);
  cachedEntitlement = entitlement;
  cachedAt = Date.now();
  relayDebugLog("license.entitlement", {
    tier: entitlement.tier,
    status: entitlement.status,
    expiresAt: entitlement.expiresAt,
  });
  return entitlement;
}

export async function getEntitlement(options: { forceRefresh?: boolean } = {}): Promise<Entitlement> {
  if (options.forceRefresh || !isCachedFresh()) {
    return refreshEntitlement();
  }
  return cachedEntitlement as Entitlement;
}

/** 校验专业版权限；未授权抛 LicenseRequiredError。 */
export async function requirePro(
  action: LicenseAction,
  options: { forceRefresh?: boolean } = {},
): Promise<void> {
  let entitlement: Entitlement;
  try {
    entitlement = await getEntitlement(options);
  } catch (error) {
    // 授权服务不可达：安全起见拒绝专业功能（fail-closed）。
    relayDebugLog("license.require_pro_failed", { action });
    throw error;
  }
  const allowed = action === "remote_control"
    ? entitlement.features.remoteControl
    : entitlement.features.botNotify;
  if (!allowed) {
    relayDebugLog("license.pro_required", { action, tier: entitlement.tier });
    throw new LicenseRequiredError(action);
  }
}

export function normalizeEntitlement(body: unknown): Entitlement {
  if (!body || typeof body !== "object") {
    return FREE_ENTITLEMENT;
  }
  const raw = body as Partial<Entitlement> & {
    tier?: unknown;
    status?: unknown;
    features?: { remoteControl?: unknown; botNotify?: unknown };
    maxDevices?: unknown;
    expiresAt?: unknown;
  };
  const tier: LicenseTier = raw.tier === "pro" ? "pro" : "free";
  const status = raw.status === "active" ? "active" : tier === "pro" ? "expired" : "none";
  const active = status === "active";
  return {
    tier,
    status,
    features: {
      remoteControl: active && raw.features?.remoteControl === true,
      botNotify: active && raw.features?.botNotify === true,
    },
    maxDevices: typeof raw.maxDevices === "number" ? raw.maxDevices : 1,
    expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : null,
  };
}

/** 测试钩子 */
export function resetLicenseCacheForTest(): void {
  cachedEntitlement = undefined;
  cachedAt = 0;
  fingerprintPromise = undefined;
}

/** 配对时登记手机 -> 电脑绑定（免费额度内可绑 1 台，Pro 可绑多台）。 */
export async function bindRelayDevice(input: {
  deviceId: string;
  clientName?: string;
}): Promise<{ ok: true } | { ok: false; code: "quota_exceeded" | "license_unavailable" | "rejected"; error: string }> {
  const fingerprint = await getMachineFingerprint();
  const base = licenseServerBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1/devices/bind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deviceId: input.deviceId,
        fingerprint,
        clientName: input.clientName,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    relayDebugLog("license.bind_transport_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, code: "license_unavailable", error: "无法连接授权服务，请稍后重试。" };
  }
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    const code = body.code === "quota_exceeded" ? "quota_exceeded" : "rejected";
    relayDebugLog("license.bind_rejected", { status: response.status, code });
    return { ok: false, code, error: body.error ?? "绑定电脑失败。" };
  }
  relayDebugLog("license.bind_ok", { deviceId: input.deviceId });
  return { ok: true };
}
