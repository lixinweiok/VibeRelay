import { createLicenseStore } from "./db.js";
import { generateLicenses, listLicenses } from "./licenses.js";

const [command, ...args] = process.argv.slice(2);
const DB_PATH = process.env.LICENSE_DB_PATH ?? "license.db";

function valueFor(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

if (command === "gen") {
  const db = createLicenseStore(DB_PATH);
  const count = Number(valueFor(args, "--count") ?? "1");
  const days = Number(valueFor(args, "--days") ?? "30");
  const tier = (valueFor(args, "--tier") ?? "pro") as "pro";
  const source = (valueFor(args, "--source") ?? "android") as "android" | "ios";
  const note = valueFor(args, "--note");
  const codes = await generateLicenses(db, { count, days, tier, source, note });
  for (const code of codes) {
    console.log(code);
  }
  console.error(`[license] 已生成 ${codes.length} 个卡密（${days} 天 / ${tier} / ${source}）`);
} else if (command === "list") {
  const db = createLicenseStore(DB_PATH);
  const rows = await listLicenses(db, 500);
  for (const row of rows) {
    console.log(
      [
        String(row.code ?? ""),
        String(row.status ?? ""),
        String(row.tier ?? ""),
        String(row.days ?? ""),
        String(row.bound_fingerprint ? String(row.bound_fingerprint).slice(0, 12) : "—"),
        String(row.expires_at ? String(row.expires_at).slice(0, 10) : "—"),
      ].join("\t"),
    );
  }
} else {
  console.log(`用法:
  node dist/cli.js gen --count 10 --days 365 --source android --note 发卡平台
  node dist/cli.js list
环境变量: LICENSE_DB_PATH（默认 license.db）`);
}
