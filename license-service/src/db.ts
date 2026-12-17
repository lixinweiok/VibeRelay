import { createClient, type Client } from "@libsql/client";

export type LicenseStore = ReturnType<typeof createLicenseStore>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  tier TEXT NOT NULL DEFAULT 'pro',
  source TEXT NOT NULL DEFAULT 'android',
  status TEXT NOT NULL DEFAULT 'unused',
  days INTEGER NOT NULL DEFAULT 30,
  expires_at TEXT,
  bound_fingerprint TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  activated_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  client_name TEXT,
  tier TEXT NOT NULL DEFAULT 'free',
  expires_at TEXT,
  bound_at TEXT NOT NULL,
  last_seen_at TEXT,
  UNIQUE(device_id, fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_bindings_device ON bindings(device_id);
CREATE INDEX IF NOT EXISTS idx_bindings_fingerprint ON bindings(fingerprint);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  action TEXT NOT NULL,
  license_code TEXT,
  device_id TEXT,
  fingerprint TEXT,
  detail TEXT
);
`;

export function createLicenseStore(dbPath: string): Client {
  const client = createClient({
    url: dbPath === ":memory:" ? "file::memory:?cache=shared" : `file:${dbPath}`,
  });
  client.executeMultiple(SCHEMA);
  return client;
}

export async function audit(
  db: Client,
  entry: {
    action: string;
    licenseCode?: string;
    deviceId?: string;
    fingerprint?: string;
    detail?: string;
  },
): Promise<void> {
  await db.execute({
    sql: "INSERT INTO audit_log (ts, action, license_code, device_id, fingerprint, detail) VALUES (?, ?, ?, ?, ?, ?)",
    args: [
      new Date().toISOString(),
      entry.action,
      entry.licenseCode ?? null,
      entry.deviceId ?? null,
      entry.fingerprint ?? null,
      entry.detail ?? null,
    ],
  });
}
