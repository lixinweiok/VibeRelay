import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

type CodexSessionModelResolverOptions = {
  codexHome?: string;
};

type CachedThreadModel = {
  model: string | undefined;
  mtimeMs: number;
  path: string;
};

export type CodexSessionModelResolver = {
  activeModel(): Promise<string | undefined>;
  threadModel(threadId: string): Promise<string | undefined>;
};

/**
 * Buckets a Codex model id into a user-facing family such as "deepseek" or
 * "gpt". Threads are grouped by family so switching between GPT models keeps
 * GPT chats visible instead of hiding every chat that used a different GPT
 * model id.
 */
export function codexModelFamily(model: string): string {
  const prefix = model.trim().split("-")[0]?.toLowerCase();
  return prefix || "unknown";
}

export function createCodexSessionModelResolver(
  options: CodexSessionModelResolverOptions = {},
): CodexSessionModelResolver {
  const codexHome = options.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");
  const cachedModels = new Map<string, CachedThreadModel>();

  return {
    async activeModel() {
      try {
        const config = await readFile(join(codexHome, "config.toml"), "utf8");
        return config.match(/^model\s*=\s*"([^"]+)"\s*$/m)?.[1];
      } catch {
        return undefined;
      }
    },

    async threadModel(threadId) {
      const cached = cachedModels.get(threadId);
      if (cached) {
        try {
          const metadata = await stat(cached.path);
          if (metadata.mtimeMs === cached.mtimeMs) {
            return cached.model;
          }
          return cacheThreadModel(threadId, cached.path, metadata.mtimeMs);
        } catch {
          cachedModels.delete(threadId);
        }
      }

      const path = await findRolloutPath(join(codexHome, "sessions"), threadId);
      if (!path) {
        return undefined;
      }

      try {
        const metadata = await stat(path);
        return cacheThreadModel(threadId, path, metadata.mtimeMs);
      } catch {
        return undefined;
      }
    },
  };

  async function cacheThreadModel(threadId: string, path: string, mtimeMs: number) {
    const model = await rolloutModel(path);
    cachedModels.set(threadId, { model, mtimeMs, path });
    return model;
  }
}

async function findRolloutPath(directory: string, threadId: string): Promise<string | undefined> {
  try {
    for (const entry of await readdir(directory, { encoding: "utf8", withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        const nested = await findRolloutPath(path, threadId);
        if (nested) {
          return nested;
        }
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(`-${threadId}.jsonl`)) {
        return path;
      }
    }
  } catch {
    return undefined;
  }

  return undefined;
}

async function rolloutModel(path: string): Promise<string | undefined> {
  try {
    const content = await readFile(path, "utf8");
    for (const line of content.split("\n")) {
      if (!line) {
        continue;
      }
      const value: unknown = JSON.parse(line);
      if (!value || typeof value !== "object") {
        continue;
      }
      const record = value as { payload?: unknown; type?: unknown };
      if (record.type !== "turn_context" || !record.payload || typeof record.payload !== "object") {
        continue;
      }
      const model = (record.payload as { model?: unknown }).model;
      if (typeof model === "string" && model) {
        return model;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}
