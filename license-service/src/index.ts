import { serve } from "@hono/node-server";
import { randomBytes } from "node:crypto";

import { createLicenseApp } from "./app.js";
import { createLicenseStore } from "./db.js";

const PORT = Number(process.env.LICENSE_PORT ?? 18888);
const DB_PATH = process.env.LICENSE_DB_PATH ?? "license.db";
const ADMIN_TOKEN = process.env.LICENSE_ADMIN_TOKEN ?? `vc-admin-${randomBytes(12).toString("hex")}`;

const db = createLicenseStore(DB_PATH);
const app = createLicenseApp(db, ADMIN_TOKEN);

if (!process.env.LICENSE_ADMIN_TOKEN) {
  console.log(`[license] 未设置 LICENSE_ADMIN_TOKEN，本次随机管理 token（重启会变化）:`);
  console.log(`[license]   ${ADMIN_TOKEN}`);
} else {
  console.log(`[license] 管理 token 已从环境变量读取。`);
}

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`[license] 授权服务已启动: http://0.0.0.0:${info.port}`);
  console.log(`[license] 数据库: ${DB_PATH}`);
});
