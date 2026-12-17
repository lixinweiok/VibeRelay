import { relayDebugLog } from "./debug-log.js";

const defaultCdpPort = 9229;
const cdpConnectTimeoutMs = 3_000;
const cdpEvaluateTimeoutMs = 2_500;

const COMPOSER_SELECTOR = `[contenteditable="true"], [role="textbox"], textarea, input[type="text"]`;

let cachedPort: number | undefined;
let cachedWs: WebSocket | undefined;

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
 * collapsed folders first and retries briefly.
 */
export async function openCodexThread(threadId: string): Promise<boolean> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return false;
  }
  const normalizedId = threadId.startsWith("local:") ? threadId : `local:${threadId}`;
  if ((await clickCodexThreadRow(ws, normalizedId)) === true) {
    return true;
  }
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
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    if ((await clickCodexThreadRow(ws, normalizedId)) === true) {
      return true;
    }
  }
  return false;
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

/** Clicks the composer stop button, which is only rendered while a turn is running. */
export async function stopCodexTurn(): Promise<boolean> {
  const ws = await connectCodexCdp();
  if (!ws) {
    return false;
  }
  const result = await cdpEvaluate(
    ws,
    `(() => {
      const stop = Array.from(document.querySelectorAll("button")).find((el) => {
        const label = (el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
        return /^(stop|\u505c\u6b62)$/i.test(label);
      });
      if (!stop) return false;
      stop.click();
      return true;
    })()`,
  );
  return result === true;
}
async function connectCodexCdp(): Promise<WebSocket | undefined> {
  if (cachedWs && cachedWs.readyState === WebSocket.OPEN) {
    return cachedWs;
  }
  cachedWs = undefined;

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
        item.url?.startsWith("app://-/index.html") &&
        !item.url.includes("initialRoute"),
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
    return ws;
  } catch (error) {
    relayDebugLog("cdp.connect_failed", { port, error: errorMessage(error) });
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

