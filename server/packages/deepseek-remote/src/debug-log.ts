import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

type DebugFields = Record<string, unknown>;

/** 单个日志文件上限；超过就轮转到 .1/.2/.3。 */
const defaultMaxLogBytes = 10 * 1024 * 1024;
/** 保留的历史文件数量。 */
const defaultKeepFiles = 3;

type LogSink = {
  bytes: number;
  fd: number;
  keepFiles: number;
  maxBytes: number;
  path: string;
};

let sink: LogSink | undefined;

export function isRelayDebugEnabled() {
  return process.env.DEEPSEEK_REMOTE_DEBUG === "1" || process.env.DEEPSEEK_REMOTE_DEBUG_STREAM === "1";
}

function positiveNumberFromEnv(name: string, fallback: number) {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

function openSink(path: string): LogSink {
  mkdirSync(dirname(path), { recursive: true });
  let bytes = 0;
  try {
    bytes = statSync(path).size;
  } catch {
    bytes = 0;
  }
  // 同步 fd + writeSync：createWriteStream 的写入是异步的，轮转时会把
  // 「已经 end 但还没落盘」的数据跟着 inode 跑掉，导致轮转出来的文件是空的。
  const fd = openSync(path, "a", 0o600);
  return {
    bytes,
    fd,
    keepFiles: positiveNumberFromEnv("DEEPSEEK_REMOTE_DEBUG_LOG_KEEP", defaultKeepFiles),
    maxBytes: positiveNumberFromEnv("DEEPSEEK_REMOTE_DEBUG_LOG_MAX_BYTES", defaultMaxLogBytes),
    path,
  };
}

/** 把 path → path.1 → path.2 … 依次后移，超出的丢弃，然后重开一个空文件。 */
function rotateSink(target: LogSink): LogSink {
  try {
    closeSync(target.fd);
  } catch {
    // 关不掉也要继续轮转，否则日志会无限增长。
  }
  try {
    for (let index = target.keepFiles; index >= 1; index -= 1) {
      const from = index === 1 ? target.path : `${target.path}.${index - 1}`;
      const to = `${target.path}.${index}`;
      if (!existsSync(from)) {
        continue;
      }
      if (index === target.keepFiles) {
        rmSync(to, { force: true });
      }
      renameSync(from, to);
    }
  } catch (error: unknown) {
    console.error(
      `[viberelay] 调试日志轮转失败（${target.path}）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return openSink(target.path);
}

function writeToLogFile(line: string) {
  const path = process.env.DEEPSEEK_REMOTE_DEBUG_LOG_PATH?.trim();
  if (!path) {
    return;
  }
  if (!sink || sink.path !== path) {
    sink = openSink(path);
  }
  const bytes = Buffer.byteLength(line);
  if (sink.bytes + bytes > sink.maxBytes) {
    sink = rotateSink(sink);
  }
  try {
    writeSync(sink.fd, line);
    sink.bytes += bytes;
  } catch (error: unknown) {
    // 以前是 .catch(() => undefined)：写不进去完全没人知道。
    console.error(
      `[viberelay] 调试日志写入失败（${sink.path}）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * 后台模式（--bg）下不再把调试行重复 echo 到 stdout：stdout 是指向
 * server.log 的重定向，重复一份会让 server.log 跟着无限增长，而用户已经被
 * 明确告知调试日志在 debug.log。前台运行时保留 echo，方便直接看。
 */
function shouldEchoToConsole() {
  return process.env.DEEPSEEK_REMOTE_BACKGROUND !== "1";
}

export function relayDebugLog(event: string, fields: DebugFields = {}) {
  if (!isRelayDebugEnabled()) {
    return;
  }

  const entry = sanitizeDebugValue({
    ts: new Date().toISOString(),
    event,
    ...fields,
  });
  const line = `${JSON.stringify(entry)}\n`;
  writeToLogFile(line);

  if (shouldEchoToConsole()) {
    console.log(`[debug] ${event} ${formatDebugFields(fields)}`.trimEnd());
  }
}

/** 单测用：丢弃当前 sink，让下一次写入重新打开文件。 */
export function resetRelayDebugLogSinkForTests() {
  try {
    if (sink) {
      closeSync(sink.fd);
    }
  } catch {
    // 已经关掉了。
  }
  sink = undefined;
}

function sanitizeDebugValue(value: unknown): unknown {
  if (value instanceof Error) {
    return {
      message: value.message,
      name: value.name,
      stack: value.stack,
    };
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeDebugValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeDebugValue(item)]),
    );
  }
  return value;
}

function formatDebugFields(fields: DebugFields) {
  return Object.entries(fields)
    .map(([key, value]) => `${key}=${formatDebugValue(value)}`)
    .join(" ");
}

function formatDebugValue(value: unknown) {
  if (value === undefined) {
    return "undefined";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return value.includes(" ") ? JSON.stringify(value) : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(sanitizeDebugValue(value));
}
