import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { relayDebugLog } from "./debug-log.js";

/**
 * Minimal client for the DeepSeek Harness (dsh) host API. dsh web exposes
 * unary RPC over POST /api/<method> and live session events over a WebSocket
 * at /api/remote.mux. The relay speaks this protocol directly so the mobile
 * app can create sessions, stream replies, and interrupt turns just like it
 * does for Codex.
 *
 * 2026-09 起 dsh web 改了三处协议约定，本文件按新约定对齐：
 *   1. 所有 /api/* 与 mux 都需要浏览器会话 cookie（用 dsh 自己的凭据文件签名）
 *   2. 方法名是 `session/list` 这种斜杠形式，不是 `session.list`
 *   3. 请求体是 `{ args: { <形参名>: ... } }`；形参名取自 dsh 的类型签名，
 *      只有 `session/list` 用 `_request`，其余统一是 `request`
 */

/**
 * dsh web 的浏览器会话 cookie：名字是 `dsh-auth-<base64url(sha256(authority))>`，
 * 值是 `v1.<base64url(payload)>.<base64url(HMAC-SHA256(secret, body))>`。
 * secret 由 dsh 自己持久化在 .credentials.yaml 里，所以无需用户干预即可签名。
 */
const dshAuthRecordKey = "client-connection/browser-session";
const dshSecretBytes = 32;
const dshCookieTtlMs = 7 * 24 * 60 * 60 * 1000;

let cachedDshCookie: { value: string; expiresAt: number } | undefined;

function dshCredentialsPath() {
  return process.env.DSH_CREDENTIALS_PATH?.trim() || join(homedir(), ".dsh", ".credentials.yaml");
}

function readDshSessionSecret(): Buffer | undefined {
  let text: string;
  try {
    text = readFileSync(dshCredentialsPath(), "utf8");
  } catch {
    return undefined;
  }

  // 只解析目标记录那一段，避免误取 refs 里的其它密钥。
  const markerIndex = text.indexOf(`${dshAuthRecordKey}:`);
  const scoped = markerIndex >= 0 ? text.slice(markerIndex) : text;
  const match = /^[ \t]*secret:[ \t]*(\S+)[ \t]*$/m.exec(scoped);
  if (!match) {
    return undefined;
  }

  try {
    const secret = Buffer.from(match[1], "base64url");
    return secret.byteLength === dshSecretBytes ? secret : undefined;
  } catch {
    return undefined;
  }
}

function dshAuthCookie(): string | undefined {
  const now = Date.now();
  if (cachedDshCookie && cachedDshCookie.expiresAt - now > 60_000) {
    return cachedDshCookie.value;
  }

  const secret = readDshSessionSecret();
  if (!secret) {
    relayDebugLog("dsh.auth.secret_missing", { path: dshCredentialsPath() });
    return undefined;
  }

  const authority = new URL(dshApiBaseUrl()).host;
  const name = `dsh-auth-${createHash("sha256").update(authority).digest("base64url")}`;
  const expiresAt = now + dshCookieTtlMs;
  const body = Buffer.from(
    JSON.stringify({ version: 1, authority, issuedAt: now, expiresAt }),
    "utf8",
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  const value = `${name}=v1.${body}.${signature}`;

  cachedDshCookie = { value, expiresAt };
  return value;
}

export type DshContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string; name?: string };

export type DshSessionSummaryRow = {
  sessionId: string;
  updatedAt: number;
  running: boolean;
  blank: boolean;
  parentSessionId?: string;
  origin?: "subagent";
  cwd?: string;
  agentPreset?: string;
  projections?: {
    /** 该会话当前的日志游标；session/page 的 throughSeq 不能超过它。 */
    asOfSeq?: number;
    values?: {
      title?: string;
      sessionStats?: { turns?: number };
      tokenUsage?: {
        uncachedInputTokens?: number;
        outputTokens?: number;
        cacheReadTokens?: number;
        cacheWriteTokens?: number;
      };
      sessionListMetadata?: { lastPromptAt?: number };
      plan?: { active?: boolean; pending?: boolean };
      /** 目标投影：dsh 自己在 session/list 里带上，无需额外 RPC。 */
      goal?: DshProjectedGoal | null;
    };
  };
};

/**
 * `session/list` 投影里的目标快照。字段是 dsh 的原始形状（数值时间戳、phase），
 * 与 relay 对外的 ThreadGoal 不同，转换在 app.ts 里做。
 */
export type DshProjectedGoal = {
  goal?: {
    id?: string;
    revision?: number;
    objective?: string;
    phase?: string;
    maxGoalRounds?: number;
  };
  roundsStarted?: number;
  createdAt?: number;
  updatedAt?: number;
};

/** dsh 内嵌图片引用（内容寻址）。取图走 session/attachment。 */
export type DshImageAttachmentRef = {
  attachmentId: string;
  mediaType?: string;
  width?: number;
  height?: number;
  bytes?: number;
  name?: string;
};

export type DshEvent = {
  type: string;
  seq: number;
  time: number;
  data: {
    turn?: number;
    step?: number;
    index?: number;
    chunk?: {
      type: string;
      index?: number;
      text?: string;
      blockType?: string;
      block?: { type: string; text?: string };
    };
    content?: Array<{ type?: string; text?: string }>;
    source?: { kind?: string; rpcId?: string };
    role?: string;
    id?: string;
    title?: string;
    message?: { role?: string; content?: Array<{ type?: string; text?: string }> };
    reason?: { kind?: string };
  };
};

export type DshMuxFrame = {
  type?: string;
  rpcId?: string;
  method?: string;
  payload?: {
    type?: string;
    sessionId?: string;
    event?: DshEvent;
    lastSeq?: number;
    running?: boolean;
    error?: { code?: string; message?: string };
    questions?: DshQuestionItem[];
    questionRpcId?: string;
    outcome?: string;
  };
};

export type DshQuestionOption = {
  label: string;
  description?: string;
};

export type DshQuestionItem = {
  id: string;
  question: string;
  detail?: string;
  header?: string;
  options?: DshQuestionOption[];
  multiSelect?: boolean;
};

export type DshQuestionAnswerItem = {
  id: string;
  selected: string[];
  custom?: string;
};

export type DshQuestionAnswer = {
  answers: DshQuestionAnswerItem[];
};

export class DshApiError extends Error {
  readonly code: string;
  readonly method: string;

  constructor(method: string, code: string, message: string) {
    super(message);
    this.name = "DshApiError";
    this.code = code;
    this.method = method;
  }
}

/**
 * dsh 有两种跑法，端口不一样，relay 必须都能接上：
 *
 *   - **网页版** `dsh web`：默认 `127.0.0.1:3080`（`dsh web --port` 或配置里的
 *     `webStartup.port` 可改）。
 *   - **桌面客户端** DeepSeek Harness.app：自带 web 服务，实测走 `127.0.0.1:19387`。
 *
 * 以前这里写死 3080，于是只要用户跑的是桌面客户端（或把网页版换了端口），
 * relay 就永远连不上 —— 表现就是「只能控制网页服务端，控制不了客户端」。
 * 现在改成按候选列表探测：谁答话就用谁。
 */
const dshDefaultApiPorts = [3080, 19387] as const;

/** 探测结果缓存：命中后一段时间内不再重复探测，避免每个 RPC 都多打一轮。 */
const dshProbeCacheTtlMs = 30_000;
let cachedDshBaseUrl: { value: string; expiresAt: number } | undefined;

/**
 * 显式配置优先：`DSH_API_URL` 给了就完全听它的，不做任何探测
 * （用户可能指到局域网另一台机器或 https 反代上）。
 */
function configuredDshBaseUrl(): string | undefined {
  const configured = process.env.DSH_API_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : undefined;
}

function dshCandidateBaseUrls(): string[] {
  const configured = configuredDshBaseUrl();
  if (configured) {
    return [configured];
  }
  // DSH_API_PORT 允许直接锁定端口（例如网页版跑在自定义端口上）。
  const configuredPort = process.env.DSH_API_PORT?.trim();
  const ports: number[] = [];
  if (configuredPort) {
    const parsed = Number(configuredPort);
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
      ports.push(parsed);
    }
  }
  for (const port of dshDefaultApiPorts) {
    if (!ports.includes(port)) {
      ports.push(port);
    }
  }
  return ports.map((port) => `http://127.0.0.1:${port}`);
}

/**
 * 一次轻量探活：能拿回 HTTP 响应就认为这个 base 是活的。
 * 401 也算活 —— 那说明 dsh 在跑，只是 relay 的 cookie 不对，这种错误应该
 * 交给 RPC 层去报，而不是被当成「端口没开」而误切到另一个端点上。
 */
async function probeDshBaseUrl(base: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${base}/api/session/list`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: nextRpcId(),
        method: "session/list",
        payload: { args: { _request: {} } },
      }),
      signal: signal ?? AbortSignal.timeout(2_000),
    });
    return response.status > 0;
  } catch {
    return false;
  }
}

/**
 * 解析 dsh 的 API 根地址。同步返回当前已知值（可能是默认端口），
 * 真正的探测由 `resolveDshApiBaseUrl()` 完成。
 */
export function dshApiBaseUrl(): string {
  const configured = configuredDshBaseUrl();
  if (configured) {
    return configured;
  }
  if (cachedDshBaseUrl && cachedDshBaseUrl.expiresAt > Date.now()) {
    return cachedDshBaseUrl.value;
  }
  return `http://127.0.0.1:${dshDefaultApiPorts[0]}`;
}

/**
 * 探测出真正在跑的 dsh 端点，并缓存结果。网页版（3080）和桌面客户端
 * （19387）都会被认出来，所以手机端两种形态都能控制。
 */
export async function resolveDshApiBaseUrl(signal?: AbortSignal): Promise<string> {
  const configured = configuredDshBaseUrl();
  if (configured) {
    return configured;
  }
  if (cachedDshBaseUrl && cachedDshBaseUrl.expiresAt > Date.now()) {
    return cachedDshBaseUrl.value;
  }

  const candidates = dshCandidateBaseUrls();
  for (const base of candidates) {
    if (await probeDshBaseUrl(base, signal)) {
      cachedDshBaseUrl = { value: base, expiresAt: Date.now() + dshProbeCacheTtlMs };
      relayDebugLog("dsh.endpoint.detected", { base });
      return base;
    }
  }

  // 一个都没探到：沿用第一个候选，让 RPC 层抛出「dsh web 未启动」那条人话错误。
  relayDebugLog("dsh.endpoint.none", { candidates });
  return candidates[0] ?? `http://127.0.0.1:${dshDefaultApiPorts[0]}`;
}

/** 探测失败后清掉缓存，下一个 RPC 会重新走一轮探测。 */
export function invalidateDshApiBaseUrl(): void {
  cachedDshBaseUrl = undefined;
}

function toWebSocketUrl(base: string): string {
  return base.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
}

/**
 * 异步版：先探出真正在跑的端点，再拼 ws 地址。mux / 事件流都走这里，
 * 这样网页版和桌面客户端都能收到实时推送。
 */
async function resolveDshWebSocketUrl(signal?: AbortSignal): Promise<string> {
  return toWebSocketUrl(await resolveDshApiBaseUrl(signal));
}

let dshRpcCounter = 0;

function nextRpcId() {
  dshRpcCounter += 1;
  return `relay-${Date.now()}-${dshRpcCounter}`;
}

/**
 * 直接按 typert 网关注册的形参名组装 `args` 调用一次 RPC。
 * 大多数端点在 `dshRpc` 里被包成一个同名形参字段；`$events/result` 这类
 * 网关内建端点则是把字段平铺在 `args` 上，所以需要这一层。
 */
async function dshRpcArgs(
  endpoint: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const base = await resolveDshApiBaseUrl(signal);
  const rpcId = nextRpcId();
  const cookie = dshAuthCookie();
  let response: Response;
  try {
    response = await fetch(`${base}/api/${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload: { args } }),
      signal,
    });
  } catch (error) {
    relayDebugLog("dsh.rpc.transport_failed", {
      method: endpoint,
      message: errorMessage(error),
    });
    // 连不上：丢掉端点缓存，下一轮会重新探测（用户可能刚换了端口 / 刚启动）。
    invalidateDshApiBaseUrl();
    throw new DshApiError(
      endpoint,
      "dsh_unreachable",
      `无法连接 DeepSeek Harness（${base}），请确认 dsh 已启动（网页版或桌面客户端均可）。`,
    );
  }
  if (response.status === 401) {
    // cookie 失效或 dsh 的会话密钥换了：丢掉缓存，下次重新签名。
    cachedDshCookie = undefined;
    throw new DshApiError(
      endpoint,
      "dsh_unauthorized",
      `DeepSeek Harness 拒绝了 relay 的访问（HTTP 401）。请确认 ${dshCredentialsPath()} 里的 secret 可用。`,
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new DshApiError(
      endpoint,
      "dsh_bad_response",
      `DeepSeek Harness 返回了无法解析的响应（HTTP ${response.status}）。`,
    );
  }
  const result = (
    body as {
      result?: { ok?: boolean; value?: unknown; error?: { code?: string; message?: string } };
    }
  )?.result;
  if (!result?.ok) {
    const error = result?.error ?? {};
    const message = error.message || `DeepSeek Harness 拒绝了 ${endpoint} 请求。`;
    relayDebugLog("dsh.rpc.rejected", { method: endpoint, code: error.code, message });
    throw new DshApiError(endpoint, error.code || "dsh_rpc_error", message);
  }
  return result.value;
}

/**
 * dsh 的 typert 网关要求恰好一个 `args` 字段，字段名就是该端点的形参名；
 * 单参对象端点用形参名包一层，无参端点给空对象。
 */
async function dshRpc(
  endpoint: string,
  argsField: string | undefined,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  return dshRpcArgs(endpoint, argsField ? { [argsField]: payload } : {}, signal);
}

export async function dshListSessions(signal?: AbortSignal): Promise<DshSessionSummaryRow[]> {
  const value = (await dshRpc("session/list", "_request", {}, signal)) as {
    items?: DshSessionSummaryRow[];
  };
  return value?.items ?? [];
}

export async function dshHostDescribe(
  signal?: AbortSignal,
): Promise<{ version?: string; cwd?: string; provider?: string; model?: string }> {
  // 新版 dsh 没有 host.describe，等价的描述端点是无参的 settings/describe。
  const value = (await dshRpc("settings/describe", undefined, {}, signal)) as {
    version?: string;
    cwd?: string;
    provider?: string;
    model?: string;
  };
  return value ?? {};
}

export async function dshCreateSession(
  cwd: string,
  signal?: AbortSignal,
): Promise<{ sessionId: string; agentPreset?: string }> {
  const value = (await dshRpc("session/create", "request", { cwd }, signal)) as {
    sessionId: string;
    agentPreset?: string;
  };
  return { sessionId: value.sessionId, agentPreset: value.agentPreset };
}

export async function dshSendPrompt(
  sessionId: string,
  content: DshContentPart[],
  signal?: AbortSignal,
): Promise<void> {
  await dshRpc(
    "session/prompt",
    "request",
    {
      // dsh 要求客户端为这条 prompt 生成一个请求 id 并持久化在对应消息上。
      requestId: `relay-${Date.now()}-${nextRpcId()}`,
      sessionId,
      mode: "queue",
      content,
      clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    signal,
  );
}

export async function dshCancelSession(sessionId: string, signal?: AbortSignal): Promise<void> {
  await dshRpc("session/cancel", "request", { sessionId }, signal);
}

export async function dshArchiveSession(
  sessionId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const value = (await dshRpc("workspace/archiveSession", "request", { sessionId }, signal)) as {
    archivedSessionIds?: string[];
  };
  return value?.archivedSessionIds ?? [];
}

/**
 * 新版 dsh 用 `session/page` 取代了 `session.history`：
 * 请求要 `{ address, throughSeq }`（throughSeq 是不超过当前 cursor 的日志切点，
 * 用列表里的 projections.asOfSeq 即可），返回 `{ records: [{ event }] }`。
 * 这里翻译回调用方原本期望的 `{ events: [{ event }] }` 形状。
 */
export async function dshSessionHistory(
  sessionId: string,
  maxMessages?: number,
  throughSeq?: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const value = (await dshRpc(
    "session/page",
    "request",
    {
      address: { kind: "session", sessionId },
      ...(typeof throughSeq === "number" && throughSeq > 0 ? { throughSeq } : {}),
      ...(maxMessages ? { maxMessages } : {}),
    },
    signal,
  )) as { records?: Array<{ event?: unknown }> };
  return { events: value?.records ?? [] };
}

export type DshMuxConnection = {
  close: () => void;
  ready: Promise<void>;
  send: (payload: unknown) => void;
};

/**
 * Opens the dsh mux WebSocket and invokes onFrame for every mux frame.
 * Resolves after the socket is open; rejects when the socket fails to open.
 */
/**
 * 打开一条已鉴权的 dsh WebSocket。Node 运行期支持 `{ headers }` 选项，
 * 但 TS 的 DOM 类型只声明了 `(url, protocols?: string | string[])`，故显式转换。
 */
function openAuthenticatedDshSocket(url: string): WebSocket {
  const cookie = dshAuthCookie();
  if (!cookie) {
    return new WebSocket(url);
  }
  return new WebSocket(url, { headers: { cookie } } as unknown as string[]);
}

export function openDshMuxStream(options: {
  onFrame: (frame: DshMuxFrame) => void;
  onClose?: (reason: string) => void;
  signal?: AbortSignal;
}): DshMuxConnection {
  // 新版 dsh 把事件流从 /api/events.mux 改名为 /api/remote.mux，且同样要 cookie。
  // 端点在这里也是异步探测出来的（网页版 3080 / 桌面客户端 19387），
  // 所以 socket 先留空，探到之后再补上。
  let socket: WebSocket | undefined;
  let settled = false;
  let resolveReady: () => void = () => {};
  let rejectReady: (error: unknown) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const onAbort = () => {
    if (settled) {
      return;
    }
    settled = true;
    try {
      socket?.close();
    } catch {}
    rejectReady(
      new DshApiError("remote.mux", "dsh_stream_aborted", "DeepSeek Harness 事件流已中止。"),
    );
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  void resolveDshWebSocketUrl(options.signal)
    .then((resolved) => {
      if (settled || options.signal?.aborted) {
        return;
      }
      const url = `${resolved}/api/remote.mux`;
      const next = openAuthenticatedDshSocket(url);
      socket = next;

      next.addEventListener("open", () => {
        if (settled) {
          return;
        }
        settled = true;
        resolveReady();
      });
      next.addEventListener("error", () => {
        if (settled) {
          return;
        }
        settled = true;
        rejectReady(
          new DshApiError(
            "remote.mux",
            "dsh_stream_failed",
            `无法连接 DeepSeek Harness 事件流（${url}）。`,
          ),
        );
      });
      next.addEventListener("message", (event) => {
        try {
          const frame = JSON.parse(String((event as MessageEvent).data)) as DshMuxFrame;
          options.onFrame(frame);
        } catch (error) {
          relayDebugLog("dsh.mux.parse_failed", { message: errorMessage(error) });
        }
      });
      next.addEventListener("close", () => {
        options.onClose?.("socket closed");
      });
    })
    .catch((error: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      rejectReady(error);
    });

  return {
    close() {
      try {
        socket?.close();
      } catch {}
    },
    ready,
    send(payload: unknown) {
      try {
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(payload));
        }
      } catch (error) {
        relayDebugLog("dsh.mux.send_failed", { message: errorMessage(error) });
      }
    },
  };
}

export type DshRemoteEventFrame =
  | { type: "ready"; clientId: string; host?: { home?: string } }
  | { type: "waterfall"; event: string; eventId: string; agentId: string; request: unknown }
  | { type: "emit"; event: string; args: unknown[] }
  | { type: "cancel"; eventId: string };

export type DshEventStream = {
  close: () => void;
  /** 收到开场 ready（拿到 clientId）后 resolve；超时也会 resolve。 */
  ready: Promise<void>;
  /** 连接期间有效的客户端身份；回答 waterfall 时必须原样回传。 */
  clientId: () => string | undefined;
};

/**
 * 打开 dsh 的「转发事件」流。这是 dsh 网页回答 `ask_user_question` /
 * 审批的唯一通道：host 把 Agent 作用域内的 waterfall 事件（如
 * `user-questions/request`）推给每个 `$events` 客户端，谁先回
 * `$events/result` 谁就决定了那次 waterfall 的结果。
 *
 * 端点名 `$events` 是 api-gateway 的内建流（不是普通 Remote 方法），
 * 参数必须是空对象，且同样只能在 mux 连接上用 `open` 帧打开。
 */
export function openDshEventStream(options: {
  onEvent: (event: DshRemoteEventFrame) => void;
  onClose?: (reason: string) => void;
}): DshEventStream {
  let socket: WebSocket | undefined;
  const streamId = randomUUID();

  let currentClientId: string | undefined;
  let readySettled = false;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const settleReady = () => {
    if (!readySettled) {
      readySettled = true;
      resolveReady();
    }
  };

  const emit = (event: DshRemoteEventFrame) => {
    try {
      options.onEvent(event);
    } catch (error) {
      relayDebugLog("dsh.events.listener_failed", { message: errorMessage(error) });
    }
  };

  void resolveDshWebSocketUrl()
    .then((resolved) => {
      if (socket) {
        return;
      }
      const next = openAuthenticatedDshSocket(`${resolved}/api/remote.mux`);
      socket = next;

      next.addEventListener("open", () => {
        next.send(
          JSON.stringify({
            type: "open",
            streamId,
            endpoint: "$events",
            payload: { args: {} },
          }),
        );
      });

      next.addEventListener("message", (event) => {
        let frame: {
          type?: string;
          streamId?: string;
          value?: DshRemoteEventFrame;
          error?: { code?: string; message?: string };
        };
        try {
          frame = JSON.parse(String((event as MessageEvent).data));
        } catch {
          return;
        }
        if (frame?.streamId !== streamId) {
          return;
        }
        if (frame.type === "item") {
          const value = frame.value;
          if (!value) {
            return;
          }
          if (value.type === "ready") {
            currentClientId = value.clientId;
            relayDebugLog("dsh.events.ready", { clientId: value.clientId });
            settleReady();
            return;
          }
          emit(value);
          return;
        }
        if (frame.type === "end") {
          settleReady();
          options.onClose?.("stream ended");
          return;
        }
        if (frame.type === "error") {
          settleReady();
          options.onClose?.(frame.error?.message || "DeepSeek Harness 事件流发生错误。");
        }
      });

      next.addEventListener("close", () => {
        settleReady();
        options.onClose?.("socket closed");
      });
      next.addEventListener("error", () => {
        settleReady();
        options.onClose?.("socket error");
      });
    })
    .catch((error: unknown) => {
      settleReady();
      options.onClose?.(errorMessage(error));
    });

  // 兜底：拿不到 ready 也不能让调用方一直等下去。
  setTimeout(settleReady, 8_000);

  return {
    close() {
      try {
        socket?.close();
      } catch {}
    },
    ready,
    clientId: () => currentClientId,
  };
}

/**
 * 回答一次转发事件。`answer` 分支会把结果交给 waterfall 的调用方，
 * `decline` 分支等价于网页里的 `next()`（放弃这次请求，让下一个监听者接手）。
 */
export async function settleDshRemoteEvent(options: {
  clientId: string;
  eventId: string;
  outcome: "answer" | "decline";
  answer?: DshQuestionAnswer;
}): Promise<void> {
  const outcome =
    options.outcome === "answer"
      ? { kind: "result", value: options.answer ?? { answers: [] } }
      : { kind: "next" };
  await dshRpcArgs("$events/result", {
    clientId: options.clientId,
    eventId: options.eventId,
    outcome,
  });
  relayDebugLog("dsh.events.settled", {
    eventId: options.eventId,
    outcome: options.outcome,
  });
}

/**
 * 新版 dsh 的流式端点只能在 mux 连接上用 `open` 帧显式打开（老版“握手后被动推送”
 * 的行为已移除）。这里实现一次性读取：打开流 → 收够帧数或超时 → 关闭。
 */
async function collectDshStreamFrames(
  endpoint: string,
  args: Record<string, unknown>,
  options: { maxFrames?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<unknown[]> {
  const maxFrames = options.maxFrames ?? 1;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const url = `${await resolveDshWebSocketUrl(options.signal)}/api/remote.mux`;
  const socket = openAuthenticatedDshSocket(url);
  const streamId = randomUUID();
  const items: unknown[] = [];

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {}
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    const timer = setTimeout(() => finish(), timeoutMs);
    options.signal?.addEventListener(
      "abort",
      () => finish(new DshApiError(endpoint, "dsh_stream_aborted", `${endpoint} 流已中止。`)),
      { once: true },
    );

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "open", streamId, endpoint, payload: { args } }));
    });
    socket.addEventListener("message", (event) => {
      let frame: {
        type?: string;
        streamId?: string;
        value?: unknown;
        error?: { code?: string; message?: string };
      };
      try {
        frame = JSON.parse(String((event as MessageEvent).data));
      } catch {
        return;
      }
      if (frame?.streamId !== streamId) {
        return;
      }
      if (frame.type === "item") {
        items.push(frame.value);
        if (items.length >= maxFrames) {
          finish();
        }
        return;
      }
      if (frame.type === "end") {
        finish();
        return;
      }
      if (frame.type === "error") {
        finish(
          new DshApiError(
            endpoint,
            frame.error?.code || "dsh_stream_error",
            frame.error?.message || `${endpoint} 流出错。`,
          ),
        );
      }
    });
    socket.addEventListener("error", () => {
      finish(
        new DshApiError(
          endpoint,
          "dsh_stream_failed",
          `无法连接 DeepSeek Harness 事件流（${url}）。`,
        ),
      );
    });
  });

  return items;
}

/**
 * 读取 dsh 自己记录的归档会话 id。手机端归档时 relay 会同步给 dsh，而**在电脑 dsh
 * 网页里归档**的会话 relay 原本一无所知，于是仍会出现在手机上；这里直接取 dsh 的
 * 权威列表，实现双向同步。
 */
/**
 * 读一张会话内嵌图片的原始字节。dsh 把用户消息里的图片存成内容寻址的
 * `attachmentId`（`sha256:<hex>`），数据要通过这个端点换回来。
 */
export async function dshSessionAttachment(
  sessionId: string,
  attachmentId: string,
  signal?: AbortSignal,
): Promise<{ attachment: DshImageAttachmentRef; data: string }> {
  const value = (await dshRpc(
    "session/attachment",
    "request",
    { sessionId, attachmentId },
    signal,
  )) as { attachment?: DshImageAttachmentRef; data?: string };
  if (!value?.attachment?.attachmentId || typeof value.data !== "string") {
    throw new DshApiError(
      "session/attachment",
      "dsh_bad_response",
      "DeepSeek Harness 没有返回该图片。",
    );
  }
  return { attachment: value.attachment, data: value.data };
}

export async function dshArchivedSessionIds(signal?: AbortSignal): Promise<string[]> {
  const [frame] = await collectDshStreamFrames("workspace/follow", {}, { signal });
  const baseline = (frame as { value?: { archivedSessionIds?: unknown } } | undefined)?.value;
  const ids = baseline?.archivedSessionIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

export type DshFollowConnection = {
  close: () => void;
  /** 收到开场 snapshot（游标已确定）后 resolve；超时也会 resolve，避免卡住整个运行流。 */
  ready: Promise<void>;
};

/**
 * 新版 dsh 不再把会话事件被动推到 mux 上，必须在 mux 连接上用 `open` 帧显式打开该
 * 会话的 follow 流。这里把三类 item 翻译成 relay 既有的 `{method, payload}` 帧形状，
 * 因此下游的消费逻辑（app.ts 里那个大 switch）完全不用改：
 *   {type:'snapshot'}         → session/subscribed（lastSeq = cursor）+ 补发 records
 *   {event: SessionWireEvent} → session/event
 *   {type:'assistant-stream'} → session/event（type: assistant/chunk，实时文本增量）
 */
export function openDshSessionFollow(options: {
  sessionId: string;
  maxMessages?: number;
  onFrame: (frame: DshMuxFrame) => void;
  onClose?: (reason: string) => void;
}): DshFollowConnection {
  const sessionId = options.sessionId;
  let socket: WebSocket | undefined;
  const streamId = randomUUID();

  let subscribedSeq: number | undefined;
  let assistantSeq = 0;
  /**
   * 流式的 `chunk` 帧不带 turn/step，只有 `start` 帧带。不记住它的话，relay
   * 只能退回一个「每个回复都一样」的兜底 id，导致同一条回复在流式气泡和历史
   * 气泡里各出现一次（手机按 id 去重）。
   */
  let activeStep: number | undefined;
  let activeTurn: number | undefined;
  let readySettled = false;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const settleReady = () => {
    if (!readySettled) {
      readySettled = true;
      resolveReady();
    }
  };

  const emit = (frame: DshMuxFrame) => {
    try {
      options.onFrame(frame);
    } catch (error) {
      relayDebugLog("dsh.follow.listener_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  void resolveDshWebSocketUrl()
    .then((resolved) => {
      if (socket) {
        return;
      }
      attachSessionFollowListeners(`${resolved}/api/remote.mux`);
    })
    .catch((error: unknown) => {
      settleReady();
      options.onClose?.(errorMessage(error));
    });

  const attachSessionFollowListeners = (url: string) => {
    const next = openAuthenticatedDshSocket(url);
    socket = next;
    next.addEventListener("open", () => {
      next.send(
        JSON.stringify({
          type: "open",
          streamId,
          endpoint: "session/follow",
          payload: {
            args: {
              request: {
                address: { kind: "session", sessionId },
                assistantStream: true,
                ...(options.maxMessages === undefined ? {} : { maxMessages: options.maxMessages }),
              },
            },
          },
        }),
      );
    });

    next.addEventListener("message", (event) => {
      let frame: {
        type?: string;
        streamId?: string;
        value?: {
          type?: string;
          cursor?: number;
          records?: Array<{ event?: DshEvent }>;
          frame?: {
            type?: string;
            step?: number;
            turn?: number;
            time?: number;
            chunk?: DshEvent["data"]["chunk"];
          };
          event?: DshEvent;
        };
        error?: { code?: string; message?: string };
      };
      try {
        frame = JSON.parse(String((event as MessageEvent).data));
      } catch {
        return;
      }
      if (frame?.streamId !== streamId) {
        return;
      }

      if (frame.type === "item") {
        const value = frame.value;
        if (value?.type === "snapshot") {
          subscribedSeq = typeof value.cursor === "number" ? value.cursor : undefined;
          settleReady();
          emit({
            method: "session/subscribed",
            payload: { sessionId, lastSeq: subscribedSeq ?? 0 },
          });
          // 开场 snapshot 自带的记录也补发一次，重连后才不会缺历史。
          for (const record of value.records ?? []) {
            if (record?.event) {
              emit({ method: "session/event", payload: { sessionId, event: record.event } });
            }
          }
          return;
        }

        if (value?.type === "assistant-stream") {
          const inner = value.frame;
          if (inner?.type === "start") {
            activeTurn = typeof inner.turn === "number" ? inner.turn : activeTurn;
            activeStep = typeof inner.step === "number" ? inner.step : activeStep;
            return;
          }
          if (inner?.type === "chunk" && inner.chunk) {
            assistantSeq += 1;
            emit({
              method: "session/event",
              payload: {
                sessionId,
                event: {
                  type: "assistant/chunk",
                  // 用订阅游标之后的人造序号，避免被「已订阅」过滤掉。
                  seq: (subscribedSeq ?? 0) + assistantSeq,
                  time: inner.time ?? Date.now(),
                  data: { chunk: inner.chunk, step: activeStep, turn: activeTurn },
                },
              },
            });
          }
          return;
        }

        if (value?.event) {
          emit({ method: "session/event", payload: { sessionId, event: value.event } });
        }
        return;
      }

      if (frame.type === "end") {
        settleReady();
        options.onClose?.("stream ended");
        return;
      }
      if (frame.type === "error") {
        const message = frame.error?.message || "DeepSeek Harness 会话流发生错误。";
        settleReady();
        emit({ method: "session/event", payload: { type: "stream/error", error: frame.error } });
        options.onClose?.(message);
      }
    });

    next.addEventListener("close", () => {
      settleReady();
      options.onClose?.("socket closed");
    });
    next.addEventListener("error", () => {
      settleReady();
      // 消费方按 payload.type === "stream/error" + payload.error.message 识别，故 error 放在 payload 上。
      emit({
        method: "session/event",
        payload: {
          type: "stream/error",
          error: { message: `无法连接 DeepSeek Harness 会话流（${url}）。` },
        },
      });
      options.onClose?.("socket error");
    });
  };

  // 兜底：dsh 若不回 snapshot，也不能让运行流一直等下去。
  setTimeout(settleReady, 8_000);

  return {
    close() {
      try {
        socket?.close();
      } catch {}
    },
    ready,
  };
}

export function dshEventText(event: DshEvent): string {
  return (event.data?.content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type DshMuxListener = (frame: DshMuxFrame) => void;

export type DshSharedMux = {
  /** Subscribes to every mux frame; returns an unsubscribe function. */
  subscribe: (listener: DshMuxListener) => () => void;
  /** Sends a client frame over the shared socket. Returns false when not connected. */
  send: (payload: unknown) => boolean;
  /** Resolves once the shared socket has opened (never rejects; keeps retrying). */
  ready: Promise<void>;
  /** Closes the shared socket and forgets the singleton (test hook). */
  dispose: () => void;
};

const SHARED_MUX_RECONNECT_BASE_MS = 1_000;
const SHARED_MUX_RECONNECT_MAX_MS = 15_000;

let sharedDshMux: DshSharedMux | undefined;

/**
 * Relay-wide mux stream to dsh web. Unlike per-run streams, this socket stays
 * open for the lifetime of the process once it has been requested, so question
 * frames are observed even when no phone is streaming the affected session.
 * dsh web replays pending approval/question frames on every mux open, so a
 * reconnect never loses an unanswered question.
 */
export function connectSharedDshMux(): DshSharedMux {
  if (sharedDshMux) {
    return sharedDshMux;
  }
  const listeners = new Set<DshMuxListener>();
  let socket: WebSocket | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDelayMs = SHARED_MUX_RECONNECT_BASE_MS;
  let opening = false;
  let disposed = false;
  let readySettled = false;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const openSocket = () => {
    if (disposed || opening || socket) {
      return;
    }
    opening = true;
    // 每次（重）连都重新探测端点：用户可能在网页版和桌面客户端之间切换，
    // 或把网页版换到了别的端口。
    void resolveDshWebSocketUrl()
      .then((resolved) => {
        if (disposed || socket) {
          opening = false;
          return;
        }
        openResolvedSocket(`${resolved}/api/remote.mux`);
      })
      .catch(() => {
        opening = false;
        scheduleReconnect();
      });
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer) {
      return;
    }
    relayDebugLog("dsh.mux.shared_reconnect", { delayMs: reconnectDelayMs });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      openSocket();
    }, reconnectDelayMs);
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, SHARED_MUX_RECONNECT_MAX_MS);
  };

  const openResolvedSocket = (url: string) => {
    if (disposed || socket) {
      opening = false;
      return;
    }
    const next = openAuthenticatedDshSocket(url);
    socket = next;
    next.addEventListener("open", () => {
      if (socket !== next) {
        try {
          next.close();
        } catch {}
        return;
      }
      opening = false;
      reconnectDelayMs = SHARED_MUX_RECONNECT_BASE_MS;
      if (!readySettled) {
        readySettled = true;
        resolveReady();
      }
      relayDebugLog("dsh.mux.shared_connected");
      // dsh web starts pushing live session/event frames on a mux socket
      // after the host.describe handshake (matches the per-run stream flow).
      void dshHostDescribe().catch(() => undefined);
    });
    next.addEventListener("message", (event) => {
      try {
        const frame = JSON.parse(String((event as MessageEvent).data)) as DshMuxFrame;
        for (const listener of [...listeners]) {
          try {
            listener(frame);
          } catch (error) {
            relayDebugLog("dsh.mux.listener_failed", {
              message: error instanceof Error ? error.message : String(error),
            });
          }
        }
      } catch (error) {
        relayDebugLog("dsh.mux.parse_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
    const onClosed = () => {
      if (socket !== next) {
        return;
      }
      socket = undefined;
      opening = false;
      if (disposed) {
        return;
      }
      // 断开往往意味着 dsh 换了端点（网页版 ↔ 桌面客户端），让下一轮重连重新探测。
      invalidateDshApiBaseUrl();
      scheduleReconnect();
    };
    next.addEventListener("close", onClosed);
    next.addEventListener("error", onClosed);
  };

  sharedDshMux = {
    subscribe(listener) {
      listeners.add(listener);
      openSocket();
      return () => {
        listeners.delete(listener);
      };
    },
    send(payload) {
      try {
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(payload));
          return true;
        }
      } catch (error) {
        relayDebugLog("dsh.mux.send_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
      return false;
    },
    ready,
    dispose() {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      if (socket) {
        try {
          socket.close();
        } catch {}
        socket = undefined;
      }
      listeners.clear();
      sharedDshMux = undefined;
    },
  };
  return sharedDshMux;
}
