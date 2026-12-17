import { execFile } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type DshSessionState = "idle" | "running";

/** dsh 用户消息里内嵌的图片引用（内容寻址，取图走 session/attachment）。 */
export type DshImageRef = {
  attachmentId: string;
  mediaType?: string;
  width?: number;
  height?: number;
  bytes?: number;
  name?: string;
};

export type DshMessageRecord = {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  /** 只有 role 为 user 时可能非空。 */
  images?: DshImageRef[];
  /** 仅 assistant：该消息所属的 step。与 turn 一起在会话内唯一。 */
  step?: number;
  time: number;
  /** 仅 assistant：该消息所属的 turn。 */
  turn?: number;
};

export type DshSessionSummary = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  state: DshSessionState;
  cwd?: string;
  model?: string;
  messageCount: number;
  lastPrompt?: string;
  lastResult?: string;
};

export type DshSessionDetail = {
  summary: DshSessionSummary;
  messages: DshMessageRecord[];
};

export function dshSessionsRoot(): string {
  return process.env.DSH_SESSIONS_PATH ?? join(homedir(), ".dsh", "sessions");
}

/**
 * DSH 现在的会话存储：`~/.dsh/storages/session_projcache/sessions/session-<uuid>.json`。
 *
 * 旧的 `~/.dsh/sessions/<路径编码>/<id>/session.jsonl.zstd` 从 2026-09-11 起就不再
 * 追加了，但推送观察器一直只读旧目录，于是那之后新开的会话它一个都看不见 ——
 * 永远等不到 running → idle 的跳变，机器人通知（企业微信/飞书/钉钉/Telegram）
 * 一条都发不出去。
 *
 * 目录里除了会话文件，还混着 `session_projcache` 自己的别种记录（文件名是没有
 * `session-` 前缀的裸 uuid，内容只是**引用**了会话 id）。所以只认前缀匹配的那些。
 */
export function dshSessionProjCacheRoot(): string {
  return (
    process.env.DSH_SESSION_PROJCACHE_PATH ?? join(homedir(), ".dsh", "storages", "session_projcache", "sessions")
  );
}

const dshProjCacheSessionFilePattern = /^session-[0-9a-zA-Z-]+\.json$/;

function projCacheRowValue(rows: Record<string, unknown>, key: string): unknown {
  const row = rows[key];
  if (!row || typeof row !== "object") {
    return undefined;
  }
  return (row as { val?: unknown }).val;
}

type DshProjCacheTurn = { turn?: unknown; prompt?: unknown; response?: unknown };

function projCacheTurns(value: unknown): DshProjCacheTurn[] {
  const turns = (value as { turns?: unknown } | undefined)?.turns;
  return Array.isArray(turns) ? (turns as DshProjCacheTurn[]) : [];
}

/**
 * 把 `session_projcache` 的一条记录折成和 `summarizeDshRecords` 同形的会话小结。
 * 字段来源：state 取 `sessionStats.openStep`（有值=这一轮还没结束），
 * lastResult/lastPrompt 取 `turnOutline.turns` 的最后一条。
 */
export function summarizeDshProjCache(
  raw: unknown,
  id: string,
  updatedAt: number,
): DshSessionSummary | undefined {
  const record = (raw as { record?: unknown } | undefined)?.record;
  if (!record || typeof record !== "object") {
    return undefined;
  }
  const identity = (record as { identity?: unknown }).identity as
    | { createdAt?: unknown; cwd?: unknown }
    | undefined;
  const rows = (record as { rows?: unknown }).rows as Record<string, unknown> | undefined;
  if (!rows || typeof rows !== "object") {
    return undefined;
  }

  const title = projCacheRowValue(rows, "title");
  const stats = projCacheRowValue(rows, "sessionStats") as
    | { openStep?: unknown; turns?: unknown }
    | undefined;
  const turns = projCacheTurns(projCacheRowValue(rows, "turnOutline"));
  const model = (
    projCacheRowValue(rows, "modelSelection") as { lastUsed?: { model?: unknown } } | undefined
  )?.lastUsed?.model;

  const lastTurn = turns[turns.length - 1];
  const lastPrompt = typeof lastTurn?.prompt === "string" && lastTurn.prompt ? lastTurn.prompt : undefined;
  const lastResult = typeof lastTurn?.response === "string" && lastTurn.response ? lastTurn.response : undefined;
  const createdAt =
    typeof identity?.createdAt === "number" && identity.createdAt > 0 ? identity.createdAt : updatedAt;

  return {
    id,
    title: (typeof title === "string" && title.trim()) || lastPrompt?.slice(0, 30) || "DeepSeek 会话",
    createdAt,
    updatedAt,
    state: stats?.openStep ? "running" : "idle",
    ...(typeof identity?.cwd === "string" ? { cwd: identity.cwd } : {}),
    ...(typeof model === "string" ? { model } : {}),
    messageCount: typeof stats?.turns === "number" ? stats.turns : turns.length,
    ...(lastPrompt ? { lastPrompt } : {}),
    ...(lastResult ? { lastResult } : {}),
  };
}

export type DshLogRecord = {
  type: string;
  id?: string;
  createdAt?: number;
  cwd?: string;
  seq?: number;
  time?: number;
  data?: {
    id?: string;
    step?: number;
    turn?: number;
    title?: string;
    model?: string;
    reason?: { kind?: string };
    source?: { kind?: string; plugin?: string };
    content?: Array<{ type?: string; text?: string }>;
    message?: { id?: string; role?: string; content?: Array<{ type?: string; text?: string }> };
    header?: { config?: { model?: string } };
    config?: { model?: string };
  };
};

async function decompressZstd(filePath: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("zstd", ["-dc", filePath], {
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  } catch {
    return undefined;
  }
}

export function parseDshLog(text: string): DshLogRecord[] {
  const records: DshLogRecord[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      records.push(JSON.parse(trimmed) as DshLogRecord);
    } catch {
      // Skip malformed lines so one bad record cannot hide a whole session.
    }
  }
  return records;
}

export function summarizeDshRecords(records: DshLogRecord[]): DshSessionSummary {
  let id = "";
  let createdAt = 0;
  let cwd: string | undefined;
  let model: string | undefined;
  let title = "";
  let updatedAt = 0;
  let messageCount = 0;
  let lastPrompt: string | undefined;
  let lastResult: string | undefined;
  const turnStarts = new Map<number, number>();
  const turnEnds = new Set<number>();

  const textOf = (content: Array<{ type?: string; text?: string }> | undefined): string =>
    (content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("")
      .trim();

  for (const record of records) {
    if (record.time !== undefined && record.time > updatedAt) {
      updatedAt = record.time;
    }
    const data = record.data ?? {};
    switch (record.type) {
      case "user/message": {
        const content = textOf(data.content);
        if (data.source?.kind === "user") {
          messageCount += 1;
          if (content) {
            lastPrompt = content;
          }
        }
        break;
      }
      case "assistant/message": {
        const content = textOf(data.message?.content);
        messageCount += 1;
        if (content) {
          lastResult = content;
        }
        break;
      }
      case "session/title":
        if (typeof data.title === "string" && data.title.trim()) {
          title = data.title.trim();
        }
        break;
      case "turn/start":
        if (data.turn !== undefined) {
          turnStarts.set(data.turn, record.time ?? 0);
        }
        break;
      case "turn/end":
        if (data.turn !== undefined) {
          turnEnds.add(data.turn);
        }
        break;
      default:
        break;
    }
  }

  for (const record of records) {
    if (record.type !== "session") {
      continue;
    }
    id = record.id ?? "";
    createdAt = record.createdAt && record.createdAt > 0 ? record.createdAt : createdAt;
    cwd = record.cwd;
    break;
  }
  // Model comes from the request header snapshot.
  for (const record of records) {
    const headerModel = record.data?.header?.config?.model ?? record.data?.config?.model;
    if (record.type === "request/header" && headerModel) {
      model = headerModel;
      break;
    }
  }

  const running = [...turnStarts.keys()].some((turn) => !turnEnds.has(turn));
  const fallbackTitle = lastPrompt?.slice(0, 30) || "DeepSeek 会话";

  return {
    id,
    title: title || fallbackTitle,
    createdAt: createdAt || updatedAt || Date.now(),
    updatedAt,
    state: running ? "running" : "idle",
    cwd,
    model,
    messageCount,
    lastPrompt,
    lastResult,
  };
}

export function messagesFromDshRecords(records: DshLogRecord[]): DshMessageRecord[] {
  const messages: DshMessageRecord[] = [];
  const textOf = (content: Array<{ type?: string; text?: string }> | undefined): string =>
    (content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("")
      .trim();
  const imagesOf = (
    content: Array<{ type?: string; attachment?: DshImageRef }> | undefined,
  ): DshImageRef[] =>
    (content ?? []).flatMap((block) => {
      const attachment = block.type === "image" ? block.attachment : undefined;
      return attachment?.attachmentId ? [attachment] : [];
    });
  const reasoningOf = (content: Array<{ type?: string; text?: string }> | undefined): string | undefined => {
    const reasoning = (content ?? []).find(
      (block) => block.type === "reasoning" && typeof block.text === "string",
    );
    return reasoning?.text;
  };

  for (const record of records) {
    if (record.type === "user/message") {
      if (record.data?.source?.kind === "user") {
        const content = textOf(record.data?.content);
        const images = imagesOf(record.data?.content);
        messages.push({
          id: record.data?.id ?? `dsh-user-${record.seq ?? messages.length}`,
          role: "user",
          content,
          ...(images.length > 0 ? { images } : {}),
          time: record.time ?? 0,
        });
      }
    } else if (record.type === "assistant/message") {
      const message = record.data?.message;
      const content = textOf(message?.content);
      const reasoning = reasoningOf(message?.content);
      messages.push({
        id: message?.id ?? `dsh-assistant-${record.seq ?? messages.length}`,
        role: "assistant",
        content,
        reasoning,
        // (turn, step) 在会话内唯一（实测 167 条零重复），用来和历史/流式两侧
        // 生成同一个消息 id，避免同一条回复显示两遍。
        ...(typeof record.data?.step === "number" ? { step: record.data.step } : {}),
        ...(typeof record.data?.turn === "number" ? { turn: record.data.turn } : {}),
        time: record.time ?? 0,
      });
    }
  }
  return messages;
}

async function findSessionFile(sessionId: string): Promise<string | undefined> {
  const root = dshSessionsRoot();
  const walk = async (dir: string): Promise<string | undefined> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return undefined;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = await walk(path);
        if (found) {
          return found;
        }
      } else if (entry.isFile() && entry.name === "session.jsonl.zstd") {
        const text = await decompressZstd(path);
        if (!text) {
          continue;
        }
        const records = parseDshLog(text);
        if (records.some((record) => record.type === "session" && record.id === sessionId)) {
          return path;
        }
      }
    }
    return undefined;
  };
  return walk(root);
}

/**
 * 会话小结的缓存，键是文件路径。这个函数被推送观察器每 10 秒调一次，而它要为
 * 每个会话 spawn 一个 zstd 去解压整份日志（实测 21 个文件、解压后 120 MB+），
 * 只为了算一个几十字节的小结。不缓存的话，每 10 秒就凭空产生 ~100 MB 垃圾：
 * V8 没有内存压力不会主动回收，堆就会一路涨到三四百 MB 才触发一次 full GC
 * —— 那正是「viberelay 占 500 MB」的全部来源。
 *
 * 用 (mtime, size) 判断文件是否变过，只重新解压真正变化的那个。
 */
const dshSessionSummaryCache = new Map<
  string,
  { mtimeMs: number; size: number; summary: DshSessionSummary | undefined }
>();

/** 同样按 (mtime, size) 缓存 `session_projcache` 侧的小结。 */
const dshProjCacheSummaryCache = new Map<
  string,
  { mtimeMs: number; size: number; summary: DshSessionSummary }
>();

export function resetDshSessionSummaryCacheForTests() {
  dshSessionSummaryCache.clear();
  dshProjCacheSummaryCache.clear();
}

/** 新存储（`session_projcache`）：每 10 秒被观察到一次，同样只解析变过的文件。 */
async function listDshProjCacheSessions(): Promise<DshSessionSummary[]> {
  let entries;
  try {
    entries = await readdir(dshSessionProjCacheRoot(), { withFileTypes: true });
  } catch {
    // 目录不存在（旧版 DSH / 测试环境）时静默跳过，旧路径仍然兜底。
    return [];
  }

  const summaries: DshSessionSummary[] = [];
  const seenPaths = new Set<string>();
  const root = dshSessionProjCacheRoot();

  for (const entry of entries) {
    if (!entry.isFile() || !dshProjCacheSessionFilePattern.test(entry.name)) {
      continue;
    }
    const path = join(root, entry.name);
    seenPaths.add(path);
    const info = await stat(path).catch(() => undefined);
    const cached = dshProjCacheSummaryCache.get(path);
    if (cached && info && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      summaries.push({ ...cached.summary });
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(path, "utf8"));
    } catch {
      dshProjCacheSummaryCache.delete(path);
      continue;
    }
    const summary = summarizeDshProjCache(
      parsed,
      entry.name.slice(0, -".json".length),
      info?.mtimeMs ?? Date.now(),
    );
    if (!summary) {
      dshProjCacheSummaryCache.delete(path);
      continue;
    }
    dshProjCacheSummaryCache.set(path, {
      mtimeMs: info?.mtimeMs ?? 0,
      size: info?.size ?? 0,
      summary,
    });
    summaries.push({ ...summary });
  }

  for (const path of [...dshProjCacheSummaryCache.keys()]) {
    if (!seenPaths.has(path)) {
      dshProjCacheSummaryCache.delete(path);
    }
  }

  return summaries;
}

async function listLegacyDshSessions(): Promise<DshSessionSummary[]> {
  const root = dshSessionsRoot();
  const summaries: DshSessionSummary[] = [];
  const seenPaths = new Set<string>();

  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!entry.isFile() || entry.name !== "session.jsonl.zstd") {
        continue;
      }

      seenPaths.add(path);
      const info = await stat(path).catch(() => undefined);
      const cached = dshSessionSummaryCache.get(path);
      if (cached && info && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
        if (cached.summary) {
          summaries.push({ ...cached.summary });
        }
        continue;
      }

      const text = await decompressZstd(path);
      if (!text) {
        dshSessionSummaryCache.delete(path);
        continue;
      }
      const summary = summarizeDshRecords(parseDshLog(text));
      const usable = summary.id ? summary : undefined;
      dshSessionSummaryCache.set(path, {
        mtimeMs: info?.mtimeMs ?? 0,
        size: info?.size ?? 0,
        summary: usable,
      });
      if (usable) {
        summaries.push({ ...usable });
      }
    }
  };

  await walk(root);

  // 会话被删掉后缓存要跟着走，否则这个 Map 会一直留着旧条目。
  for (const path of [...dshSessionSummaryCache.keys()]) {
    if (!seenPaths.has(path)) {
      dshSessionSummaryCache.delete(path);
    }
  }

  return summaries.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 全部会话小结，新旧两个存储合并。
 *
 * `session_projcache` 是权威来源；旧目录里那些新目录没有的历史会话（2026-09-11
 * 之前开的）继续保留，否则手机上的历史列表会突然少一截。
 */
export async function listDshSessions(): Promise<DshSessionSummary[]> {
  const [projCache, legacy] = await Promise.all([listDshProjCacheSessions(), listLegacyDshSessions()]);
  const byId = new Map<string, DshSessionSummary>();
  for (const summary of legacy) {
    byId.set(summary.id, summary);
  }
  for (const summary of projCache) {
    byId.set(summary.id, summary);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function readDshSession(sessionId: string): Promise<DshSessionDetail | undefined> {
  const filePath = await findSessionFile(sessionId);
  if (!filePath) {
    return undefined;
  }
  const text = await decompressZstd(filePath);
  if (!text) {
    return undefined;
  }
  const records = parseDshLog(text);
  const summary = summarizeDshRecords(records);
  const messages = messagesFromDshRecords(records);
  if (!summary.id) {
    return undefined;
  }
  return { summary, messages };
}

export async function dshSessionUpdatedAt(sessionId: string): Promise<number> {
  const filePath = await findSessionFile(sessionId);
  if (!filePath) {
    return 0;
  }
  try {
    const info = await stat(filePath);
    return info.mtimeMs;
  } catch {
    return 0;
  }
}
