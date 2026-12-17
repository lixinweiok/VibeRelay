import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";

import type { Client } from "@libsql/client";
import {
  activateLicense,
  bindDevice,
  deviceQuota,
  generateLicenses,
  listLicenses,
  revokeLicense,
  unbindDevice,
  validateFingerprint,
} from "./licenses.js";

const jsonBody = async <T extends z.ZodType>(c: Context, schema: T): Promise<{ ok: true; data: z.infer<T> } | { ok: false; error: string }> => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, error: "请求体不是合法 JSON" };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "参数不合法" };
  }
  return { ok: true, data: parsed.data };
};

const activateSchema = z.object({
  code: z.string().min(4),
  deviceId: z.string().min(4),
  fingerprint: z.string().min(4),
  clientName: z.string().max(64).optional(),
});
const bindSchema = z.object({
  deviceId: z.string().min(4),
  fingerprint: z.string().min(4),
  clientName: z.string().max(64).optional(),
});
const quotaSchema = z.object({ deviceId: z.string().min(4) });
const validateSchema = z.object({ fingerprint: z.string().min(4) });
const unbindSchema = z.object({ deviceId: z.string().min(4), fingerprint: z.string().min(4) });
const revokeSchema = z.object({ code: z.string().min(4) });
const genSchema = z.object({
  count: z.number().int().min(1).max(200).default(1),
  days: z.number().int().min(1).max(3650).default(30),
  tier: z.enum(["pro"]).default("pro"),
  source: z.enum(["android", "ios"]).default("android"),
  note: z.string().max(128).optional(),
});

export function createLicenseApp(db: Client, adminToken: string) {
  const app = new Hono();

  const requireAdmin = async (c: Context, next: () => Promise<void>) => {
    const auth = c.req.header("authorization") ?? "";
    if (auth !== `Bearer ${adminToken}`) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  };

  app.get("/api/v1/health", (c) => c.json({ ok: true, service: "deepseek-remote-license" }));

  // 卡密激活（安卓输入卡密 / iOS 校验后映射）
  app.post("/api/v1/licenses/activate", async (c) => {
    const body = await jsonBody(c, activateSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    console.log(
      "[license] activate attempt",
      JSON.stringify({
        code: body.data.code,
        deviceId: body.data.deviceId,
        fingerprint: body.data.fingerprint,
        clientName: body.data.clientName,
      }),
    );
    const result = await activateLicense(db, body.data);
    if (!result.ok) return c.json({ error: result.error }, 403);
    return c.json({ ok: true, entitlement: result.entitlement });
  });

  // 手机端：查配额（决定是否弹付费）
  app.post("/api/v1/devices/quota", async (c) => {
    const body = await jsonBody(c, quotaSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    return c.json(await deviceQuota(db, body.data.deviceId));
  });

  // 手机端：绑定新电脑（扫码配对时）
  app.post("/api/v1/devices/bind", async (c) => {
    const body = await jsonBody(c, bindSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    const result = await bindDevice(db, body.data);
    if (!result.ok) return c.json({ error: result.error, code: "quota_exceeded" }, 403);
    return c.json({ ok: true, quota: result.quota });
  });

  // 电脑端：授权校验（远程/机器人功能开关）
  app.post("/api/v1/licenses/validate", async (c) => {
    const body = await jsonBody(c, validateSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    return c.json(await validateFingerprint(db, body.data.fingerprint));
  });

  // 自助解绑
  app.post("/api/v1/devices/unbind", async (c) => {
    const body = await jsonBody(c, unbindSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    const result = await unbindDevice(db, body.data);
    if (!result.ok) return c.json({ error: result.error }, 404);
    return c.json({ ok: true });
  });

  // ---- 管理后台 ----
  app.get("/admin", async (c) => {
    const auth = c.req.header("authorization") ?? "";
    if (auth !== `Bearer ${adminToken}`) {
      return c.html(adminLoginPage());
    }
    const licenses = await listLicenses(db, 200);
    return c.html(adminPage(licenses, adminToken));
  });

  app.post("/api/v1/admin/licenses/generate", async (c) => {
    const auth = c.req.header("authorization") ?? "";
    if (auth !== `Bearer ${adminToken}`) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const body = await jsonBody(c, genSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    const codes = await generateLicenses(db, body.data);
    return c.json({ ok: true, codes });
  });

  app.post("/api/v1/admin/licenses/revoke", async (c) => {
    const auth = c.req.header("authorization") ?? "";
    if (auth !== `Bearer ${adminToken}`) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const body = await jsonBody(c as never, revokeSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    const result = await revokeLicense(db, body.data.code);
    if (!result.ok) return c.json({ error: result.error }, 404);
    return c.json({ ok: true });
  });

  return app;
}

function adminLoginPage(): string {
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>授权管理</title>
<body style="font-family:system-ui;max-width:480px;margin:80px auto">
<h2>授权管理后台</h2>
<p>请在请求头加 <code>Authorization: Bearer &lt;token&gt;</code>，或使用带 token 的地址访问。</p>
</body></html>`;
}

function adminPage(licenses: Array<Record<string, unknown>>, token: string): string {
  const rows = licenses
    .map((l) => {
      const code = String(l.code ?? "");
      const status = String(l.status ?? "");
      const badge =
        status === "active"
          ? '<span style="color:#0a7d33;font-weight:bold">已激活</span>'
          : status === "revoked"
            ? '<span style="color:#b00">已撤销</span>'
            : '<span style="color:#777">未使用</span>';
      return `<tr>
        <td><code>${code}</code></td>
        <td>${String(l.tier ?? "")}</td>
        <td>${String(l.days ?? "")} 天</td>
        <td>${badge}</td>
        <td>${String(l.bound_fingerprint ? String(l.bound_fingerprint).slice(0, 12) + "…" : "—")}</td>
        <td>${String(l.expires_at ? String(l.expires_at).slice(0, 10) : "—")}</td>
        <td>${String(l.note ?? "")}</td>
        <td><button data-revoke="${code}">撤销</button></td>
      </tr>`;
    })
    .join("");

  return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>授权管理</title>
<style>
body{font-family:system-ui;max-width:980px;margin:24px auto;color:#222}
table{border-collapse:collapse;width:100%}
td,th{border:1px solid #ddd;padding:6px 8px;font-size:13px;text-align:left}
button{cursor:pointer}
form{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0;padding:12px;background:#f6f6f6;border-radius:8px}
label{font-size:13px}
</style>
<h2>授权管理后台</h2>
<form id="gen">
  <label>生成数量 <input name="count" type="number" min="1" max="200" value="1"></label>
  <label>有效期(天) <input name="days" type="number" min="1" max="3650" value="30"></label>
  <label>渠道
    <select name="source"><option value="android">安卓</option><option value="ios">iOS</option></select>
  </label>
  <label>备注 <input name="note" type="text" placeholder="发卡平台/买家"></label>
  <button type="submit">生成卡密</button>
</form>
<div id="out" style="font-size:13px;white-space:pre-wrap"></div>
<table><thead><tr><th>卡密</th><th>等级</th><th>时长</th><th>状态</th><th>绑定电脑</th><th>到期</th><th>备注</th><th></th></tr></thead>
<tbody>${rows}</tbody></table>
<script>
const token = ${JSON.stringify(token)};
const h = () => ({ "content-type": "application/json", authorization: "Bearer " + token });
document.querySelector("#gen").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const res = await fetch("/api/v1/admin/licenses/generate", {
    method: "POST", headers: h(),
    body: JSON.stringify({
      count: Number(f.get("count")), days: Number(f.get("days")),
      source: f.get("source"), note: f.get("note") || undefined,
    }),
  });
  const data = await res.json();
  document.querySelector("#out").textContent = data.codes ? data.codes.join("\\n") : (data.error || "失败");
});
document.querySelectorAll("button[data-revoke]").forEach((b) => b.addEventListener("click", async () => {
  if (!confirm("确认撤销卡密 " + b.dataset.revoke + "？")) return;
  await fetch("/api/v1/admin/licenses/revoke", {
    method: "POST", headers: h(),
    body: JSON.stringify({ code: b.dataset.revoke }),
  });
  location.reload();
}));
</script>
</body></html>`;
}
