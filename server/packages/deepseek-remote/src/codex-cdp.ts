import { relayDebugLog } from "./debug-log.js";

const defaultCdpPort = 9229;
const cdpConnectTimeoutMs = 3_000;
const cdpEvaluateTimeoutMs = 2_500;

const COMPOSER_SELECTOR = `[contenteditable="true"], [role="textbox"], textarea, input[type="text"]`;

/**
 * 桌面客户端（Electron）暴露的页面 URL。Codex 桌面版是
 * `app://-/index.html`；DeepSeek Harness 用同一套 Electron 外壳，路径可能是
 * `app://.../index.html`。这里放宽到「app:// 协议 + index.html」，
 * 免得换了壳就整个 CDP 控制失效。
 */
function isControllableAppPage(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  return url.startsWith("app://") && url.includes("index.html");
}

let cachedPort: number | undefined;
let cachedWs: WebSocket | undefined;

/**
 * CDP 连不上时按这个节奏退避。注意：**不永久放弃** —— 用户之后打开调试端口
 * 必须能自动恢复，所以只是把重试从「每 2 秒一次」压到「最多每分钟一次」，
 * 并把失败日志节流，避免 5 天刷出几千条同样的记录。
 */
const cdpRetryDelaysMs = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 60_000] as const;
/** 每 N 次失败才记一条日志（第一次总是记）。 */
const cdpFailureLogEvery = 30;

let cdpFailures = 0;
let cdpNextAttemptAt = 0;

/**
 * Probes whether the desktop Codex app exposes its Chrome DevTools Protocol
 * endpoint on the configured port. Used to tell "CDP is unavailable" apart
 * from "CDP works but the requested thread is missing" when opening a thread
 * fails, so the mobile app can stay quiet on the former instead of showing a
 * misleading "session not found" alert.
 */
export async function isCodexCdpAvailable(): Promise<boolean> {
  const port = resolveCdpPort();
  if (!port) {
    return false;
  }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(cdpConnectTimeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The desktop Codex app (built on Chromium/Electron) exposes a remote
 * debugging port. Its chat composer is a webview textbox that macOS/Windows
 * accessibility APIs cannot read, so we read and focus it over the Chrome
 * DevTools Protocol instead.
 */
export async function readCodexComposerText(): Promise<string | undefined> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return undefined;
  }
  const result = await cdpEvaluate(
    ws,
    `(() => {
      const active = document.activeElement && document.activeElement.matches(${JSON.stringify(COMPOSER_SELECTOR)})
        ? document.activeElement
        : null;
      const visible = Array.from(document.querySelectorAll(${JSON.stringify(COMPOSER_SELECTOR)})).filter((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 40 && rect.height > 10 && style.visibility !== "hidden" && style.display !== "none";
      });
      const el = active ?? visible[visible.length - 1] ?? null;
      if (!el) return "";
      const raw = el.value !== undefined ? String(el.value) : el.innerText || el.textContent || "";
      if (/^[\\r\\n]*$/.test(raw)) return "";
      return raw.replace(/\\n{2,}/g, "\\n").replace(/^\\n+|\\n+$/g, "");
    })()`,
  );
  if (result === undefined) {
    return undefined;
  }
  return typeof result === "string" ? result : undefined;
}

/**
 * Opens a thread in the desktop Codex app by clicking its sidebar row over
 * CDP. If the row is hidden because its project folder is collapsed, expands
 * collapsed folders first and retries briefly. When the exact row is missing
 * (the desktop app sometimes keeps a `client-new-thread:` draft row instead
 * of swapping in the real thread id), falls back to clicking the draft row
 * whose displayed title matches the requested thread.
 */
export async function openCodexThread(
  threadId: string,
  options?: { title?: string },
): Promise<boolean> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return false;
  }
  const normalizedId = threadId.startsWith("local:") ? threadId : `local:${threadId}`;
  if ((await clickCodexThreadRow(ws, normalizedId)) === true) {
    return true;
  }
  await expandCollapsedSidebarFolders(ws);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    if ((await clickCodexThreadRow(ws, normalizedId)) === true) {
      return true;
    }
  }
  if (options?.title) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      if ((await clickDraftThreadRowByTitle(ws, options.title)) === true) {
        return true;
      }
    }
  }
  return false;
}

async function expandCollapsedSidebarFolders(ws: WebSocket): Promise<void> {
  await cdpEvaluate(
    ws,
    `(() => {
      let expanded = false;
      for (const el of document.querySelectorAll(
        '[data-app-action-sidebar-project-id][aria-expanded="false"]',
      )) {
        el.click();
        expanded = true;
      }
      return expanded;
    })()`,
  );
}

async function clickCodexThreadRow(ws: WebSocket, normalizedThreadId: string): Promise<boolean> {
  const result = await cdpEvaluate(
    ws,
    `(() => {
      const target = document.querySelector(${JSON.stringify(
        `[data-app-action-sidebar-thread-id="${normalizedThreadId}"]`,
      )});
      if (!target) return false;
      target.click();
      return true;
    })()`,
  );
  return result === true;
}

/**
 * Clicks the first sidebar draft row (`client-new-thread:` id) whose
 * displayed title matches the given title. Draft rows keep their temporary
 * id when the desktop app fails to persist the swap to the real thread id,
 * but clicking them still opens the underlying conversation.
 */
async function clickDraftThreadRowByTitle(ws: WebSocket, title: string): Promise<boolean> {
  const needle = normalizeThreadTitle(title);
  if (needle.length < 4) {
    return false;
  }
  const result = await cdpEvaluate(
    ws,
    `(() => {
      const needle = ${JSON.stringify(needle.toLowerCase())};
      const rows = Array.from(document.querySelectorAll(
        '[data-app-action-sidebar-thread-id^="local:client-new-thread:"]',
      ));
      for (const row of rows) {
        const rowTitle = (row.getAttribute('data-app-action-sidebar-thread-title') ?? '').replace(/\\s+/g, ' ').trim();
        if (!rowTitle) continue;
        const candidate = rowTitle.replace(/[…。.,，\\s]+$/g, '').toLowerCase();
        if (needle === candidate || needle.startsWith(candidate) || candidate.startsWith(needle) || needle.includes(candidate) || candidate.includes(needle)) {
          row.click();
          return true;
        }
      }
      return false;
    })()`,
  );
  return result === true;
}

function normalizeThreadTitle(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/[…。.,，\s]+$/g, "")
    .trim();
}

/**
 * Reads the thread id of the desktop Codex sidebar row that is currently
 * selected. Returns the relay-style id (the `local:` namespace prefix is
 * stripped) or undefined when CDP is unavailable or nothing is selected.
 */
export async function readSelectedCodexThreadId(): Promise<string | undefined> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return undefined;
  }
  const result = await cdpEvaluate(
    ws,
    `document.querySelector('[data-app-action-sidebar-thread-selected="true"]')?.getAttribute('data-app-action-sidebar-thread-id') ?? undefined`,
  );
  if (typeof result !== "string" || !result) {
    return undefined;
  }
  return result.startsWith("local:") ? result.slice("local:".length) : result;
}

/** Focuses the composer textbox so keyboard actions land in the right place. */
export async function focusCodexComposer(): Promise<boolean> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return false;
  }
  const result = await cdpEvaluate(
    ws,
    `(() => {
      const visible = Array.from(document.querySelectorAll(${JSON.stringify(COMPOSER_SELECTOR)})).filter((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 40 && rect.height > 10 && style.visibility !== "hidden" && style.display !== "none";
      });
      const el = visible[visible.length - 1] ?? null;
      if (!el) return false;
      el.focus();
      return document.activeElement === el || visible.includes(document.activeElement);
    })()`,
  );
  return result === true;
}

/**
 * Stops the turn currently running in the desktop Codex app by clicking its
 * composer stop button over CDP. When a run is in progress the desktop swaps
 * the composer submit button for a stop button (its tooltip becomes the
 * localized "stop" label), so we only click a stop-labelled button that lives
 * inside the composer area. Never clicks the plain submit button, so an idle
 * composer is left untouched.
 */
export async function stopCodexTurn(): Promise<boolean> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return false;
  }
  const result = await cdpEvaluate(
    ws,
    `(() => {
      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          rect.width >= 16 &&
          rect.height >= 16 &&
          style.visibility !== "hidden" &&
          style.display !== "none"
        );
      };
      const stopLabel = (el) =>
        \`\${el.getAttribute("aria-label") ?? ""} \${el.getAttribute("title") ?? ""} \${el.getAttribute("data-tooltip") ?? ""} \${el.innerText ?? ""}\`;
      const looksLikeStop = (el) => /(stop|停止|halt|interrupt)/i.test(stopLabel(el));
      const inputs = Array.from(document.querySelectorAll(${JSON.stringify(COMPOSER_SELECTOR)}));
      const visibleInput = inputs
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 40 && rect.height > 10 && style.visibility !== "hidden" && style.display !== "none";
        })
        .pop();
      const composer = visibleInput
        ? visibleInput.closest("form, [data-app-action], [class*='omposer'], [class*='Omposer']")
        : null;
      if (composer) {
        const stopButton = Array.from(
          composer.querySelectorAll('button, [role="button"]'),
        ).find((el) => isVisible(el) && looksLikeStop(el));
        if (stopButton) {
          stopButton.click();
          return true;
        }
      }
      return false;
    })()`,
  );
  return result === true;
}

async function connectCodexCdp(): Promise<WebSocket | undefined> {
  if (cachedWs && cachedWs.readyState === WebSocket.OPEN) {
    return cachedWs;
  }
  cachedWs = undefined;

  if (Date.now() < cdpNextAttemptAt) {
    return undefined;
  }

  const port = resolveCdpPort();
  if (!port) {
    return undefined;
  }

  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(cdpConnectTimeoutMs),
    });
    if (!response.ok) {
      return undefined;
    }
    const targets = (await response.json()) as Array<{
      type?: string;
      url?: string;
      webSocketDebuggerUrl?: string;
    }>;
    const target = targets.find(
      (item) =>
        item.type === "page" &&
        isControllableAppPage(item.url) &&
        !item.url?.includes("initialRoute"),
    );
    const wsUrl = target?.webSocketDebuggerUrl;
    if (!wsUrl) {
      return undefined;
    }

    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP connect timeout")), cdpConnectTimeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP connect error"));
      });
    });
    ws.addEventListener("close", () => {
      if (cachedWs === ws) {
        cachedWs = undefined;
      }
    });
    cachedWs = ws;
    cachedPort = port;
    cdpFailures = 0;
    cdpNextAttemptAt = 0;
    return ws;
  } catch (error) {
    cdpFailures += 1;
    const delay = cdpRetryDelaysMs[Math.min(cdpFailures - 1, cdpRetryDelaysMs.length - 1)];
    cdpNextAttemptAt = Date.now() + delay;
    if (cdpFailures === 1 || cdpFailures % cdpFailureLogEvery === 0) {
      relayDebugLog("cdp.connect_failed", {
        port,
        error: errorMessage(error),
        failures: cdpFailures,
        nextRetryMs: delay,
      });
    }
    return undefined;
  }
}

function resolveCdpPort(): number | undefined {
  const configured = process.env.DEEPSEEK_REMOTE_CDP_PORT?.trim();
  if (configured) {
    const parsed = Number(configured);
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
      return parsed;
    }
  }
  if (cachedPort) {
    return cachedPort;
  }
  return defaultCdpPort;
}

async function cdpEvaluate(ws: WebSocket, expression: string): Promise<unknown> {
  return new Promise((resolve) => {
    const requestId = nextRequestId();
    const timer = setTimeout(() => {
      ws.removeEventListener("message", onMessage);
      resolve(undefined);
    }, cdpEvaluateTimeoutMs);
    const onMessage = (event: MessageEvent) => {
      let message: {
        id?: number;
        result?: { result?: { value?: unknown }; exceptionDetails?: unknown };
      };
      try {
        message = JSON.parse(String(event.data)) as typeof message;
      } catch {
        return;
      }
      if (message.id !== requestId) {
        return;
      }
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      if (message.result?.exceptionDetails) {
        resolve(undefined);
        return;
      }
      resolve(message.result?.result?.value);
    };
    ws.addEventListener("message", onMessage);
    try {
      ws.send(
        JSON.stringify({
          id: requestId,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true },
        }),
      );
    } catch {
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      resolve(undefined);
    }
  });
}

let requestIdCounter = 0;
function nextRequestId() {
  requestIdCounter += 1;
  return requestIdCounter;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
