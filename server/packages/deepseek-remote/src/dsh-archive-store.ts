import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { deepseekRemoteDataPath } from "./paths.js";

const archivedFileName = "dsh-archived.json";
let cachedArchivedIds: Set<string> | undefined;

async function loadArchivedIds(): Promise<Set<string>> {
  if (cachedArchivedIds) {
    return cachedArchivedIds;
  }
  const path = deepseekRemoteDataPath(archivedFileName);
  try {
    const payload = JSON.parse(await readFile(path, "utf8")) as { sessionIds?: string[] };
    cachedArchivedIds = new Set(Array.isArray(payload.sessionIds) ? payload.sessionIds : []);
  } catch {
    cachedArchivedIds = new Set();
  }
  return cachedArchivedIds;
}

export async function isDshSessionArchived(sessionId: string): Promise<boolean> {
  return (await loadArchivedIds()).has(sessionId);
}

export async function loadArchivedDshSessionIds(): Promise<Set<string>> {
  return loadArchivedIds();
}

export async function archiveDshSession(sessionId: string): Promise<void> {
  const archived = await loadArchivedIds();
  archived.add(sessionId);
  const path = deepseekRemoteDataPath(archivedFileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ sessionIds: [...archived] }, null, 2)}\n`, {
    mode: 0o600,
  });
}
