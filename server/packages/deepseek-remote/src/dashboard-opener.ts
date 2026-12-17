/**
 * 打开本机 relay 管理网页（dashboard）。
 *
 * 打包成单文件可执行后，双击即用：服务起来后自动把控制台网页推到默认浏览器。
 * 这里只做两件事：等待端口真正可访问（避免打开一个连接被拒的空白页），
 * 以及按平台调用系统默认浏览器打开。
 */

import { spawn } from "node:child_process";
import { platform as currentPlatform } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const defaultReadyTimeoutMs = 20_000;
const readyPollIntervalMs = 200;

export type OpenDashboardResult =
  | { readonly kind: "opened"; readonly url: string }
  | { readonly kind: "timeout"; readonly url: string }
  | { readonly kind: "unsupported"; readonly url: string };

export function isDashboardAutoOpenEnabled() {
  return process.env.DEEPSEEK_REMOTE_OPEN_DASHBOARD === "1";
}

export function dashboardUrl(port: number, host: string) {
  const connectHost = host === "0.0.0.0" || host === "::" || host === "::0" ? "127.0.0.1" : host;
  return `http://${connectHost}:${port}/`;
}

export async function openDashboardWhenReady(
  url: string,
  options: { readonly timeoutMs?: number } = {},
): Promise<OpenDashboardResult> {
  if (!(await waitForDashboard(url, options.timeoutMs ?? defaultReadyTimeoutMs))) {
    return { kind: "timeout", url };
  }

  if (await openUrl(url)) {
    return { kind: "opened", url };
  }
  return { kind: "unsupported", url };
}

/**
 * 轮询 dashboard 直到返回 2xx/3xx，或超时。
 */
export async function waitForDashboard(url: string, timeoutMs = defaultReadyTimeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(2_000),
      });
      if (response.status > 0 && response.status < 400) {
        return true;
      }
    } catch {
      // 端口还没起来，继续轮询
    }
    await delay(readyPollIntervalMs);
  }
  return false;
}

export async function openUrl(url: string) {
  const command = openCommand(url);
  if (!command) {
    return false;
  }

  try {
    const child = spawn(command.file, command.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function openCommand(url: string) {
  switch (currentPlatform()) {
    case "darwin":
      return { file: "open", args: [url] };
    case "win32":
      // `start` 是 cmd 内置命令，第一个空引号参数是窗口标题占位。
      return { file: "cmd", args: ["/c", "start", "", url] };
    case "linux":
      return { file: "xdg-open", args: [url] };
    default:
      return undefined;
  }
}
