import { homedir } from "node:os";
import { join } from "node:path";

import { connect } from "./libsql-database.js";

type CodexThreadStoreOptions = {
  codexHome?: string;
};

export type CodexThreadRecord = {
  id: string;
  title: string;
  preview: string;
  cwd: string;
  source: string;
  model: string | undefined;
  modelProvider: string;
  createdAt: number;
  updatedAt: number;
};

export type CodexThreadStore = {
  listVisibleThreads(): Promise<CodexThreadRecord[]>;
};

/**
 * Reads the Codex app-server thread index (`state_5.sqlite`) so the relay can
 * enumerate every visible desktop thread instead of relying on the
 * app-server `thread/list` RPC, which scopes results to the currently
 * configured model provider and hides chats created under other providers.
 */
export function createCodexThreadStore(options: CodexThreadStoreOptions = {}): CodexThreadStore {
  const codexHome = options.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");
  const stateDatabasePath = join(codexHome, "state_5.sqlite");
  let database: ReturnType<typeof connect> | undefined;

  return {
    async listVisibleThreads() {
      try {
        database ??= connect(stateDatabasePath);
        const rows = await database
          .prepare(
            `SELECT id, name, title, preview, cwd, source, model, model_provider,
                    created_at_ms, updated_at_ms, archived
             FROM threads
             WHERE archived = 0
             ORDER BY updated_at_ms DESC
             LIMIT 200`,
          )
          .all();
        return rows.flatMap(mapThreadRow);
      } catch {
        return [];
      }
    },
  };
}

function mapThreadRow(row: Record<string, unknown>): CodexThreadRecord[] {
  const id = stringValue(row.id);
  const source = stringValue(row.source);
  if (!id || !source || source === "unknown" || source.startsWith("{")) {
    return [];
  }
  const createdAtMs = numberValue(row.created_at_ms) ?? (numberValue(row.created_at) ?? 0) * 1000;
  const updatedAtMs = numberValue(row.updated_at_ms) ?? (numberValue(row.updated_at) ?? 0) * 1000;
  return [
    {
      id,
      title: stringValue(row.name) || stringValue(row.title) || "Untitled thread",
      preview: stringValue(row.preview),
      cwd: stringValue(row.cwd),
      source,
      model: stringValue(row.model) || undefined,
      modelProvider: stringValue(row.model_provider) || "unknown",
      createdAt: Math.floor(createdAtMs / 1000),
      updatedAt: Math.floor(updatedAtMs / 1000),
    },
  ];
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown) {
  return typeof value === "number" ? value : undefined;
}
