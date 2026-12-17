import { spawn, type ChildProcess } from "node:child_process";
import { platform as currentPlatform } from "node:os";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { z } from "zod";

import { relayDebugLog } from "./debug-log.js";
import { deepseekRemoteDataPath } from "./paths.js";

export const RemoteTunnelSettingsSchema = z.object({
  enabled: z.boolean(),
  serverAddr: z.string().min(1),
  serverPort: z.number().int().min(1).max(65535),
  remotePort: z.number().int().min(1).max(65535),
  localPort: z.number().int().min(1).max(65535),
  token: z.string().min(1),
});

export const RemoteTunnelStatusSchema = z.object({
  enabled: z.boolean(),
  running: z.boolean(),
  pid: z.number().int().nullable(),
  publicUrl: z.string().nullable(),
  binaryPresent: z.boolean(),
  lastError: z.string().nullable(),
});

export const RemoteTunnelSettingsResponseSchema = z.object({
  settings: RemoteTunnelSettingsSchema,
  status: RemoteTunnelStatusSchema,
});

export type RemoteTunnelSettings = z.infer<typeof RemoteTunnelSettingsSchema>;
export type RemoteTunnelStatus = z.infer<typeof RemoteTunnelStatusSchema>;
export type RemoteTunnelSettingsResponse = z.infer<typeof RemoteTunnelSettingsResponseSchema>;
export type UpdateRemoteTunnelSettingsRequest = RemoteTunnelSettings;

export type RemoteTunnelController = {
  apply(): Promise<void>;
  stop(): Promise<void>;
  getStatus(): RemoteTunnelStatus;
};

const settingsFileName = "remote-tunnel.json";
const defaultSettings: RemoteTunnelSettings = {
  enabled: false,
  serverAddr: "",
  serverPort: 17000,
  remotePort: 18787,
  localPort: 8787,
  token: "",
};

// 共享 frps 上每个用户可用的远程端口范围（云端防火墙需放行该范围）。
export const remotePortRange = { start: 10000, end: 20000 };

function remotePortInRange(port: number): boolean {
  return port >= remotePortRange.start && port <= remotePortRange.end;
}

// frpc 启动后存活时间低于该阈值即视为登录/配置失败（例如云端 frps 未运行）。
const loginFailureUptimeMs = 15_000;
const maxConsecutiveFailures = 5;
const maxRestartBackoffMs = 30_000;

let settingsLoaded = false;
let settings: RemoteTunnelSettings = defaultSettings;

function frpcBinaryPath() {
  return deepseekRemoteDataPath(
    currentPlatform() === "win32" ? "bin/frpc.exe" : "bin/frpc",
  );
}

function frpcConfigPath() {
  return deepseekRemoteDataPath("frpc.toml");
}

function escapeTomlString(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

let proxyNameSuffix: string | undefined;

// 每个 relay 实例的代理名带唯一后缀，避免共享 frps 上多个实例抢占同一个代理名
// （frps 拒绝同名代理：proxy [deepseek-remote] already exists）。
function relayProxyName() {
  if (!proxyNameSuffix) {
    try {
      const identity = readFileSync(deepseekRemoteDataPath("server-identity-key"), "utf8").trim();
      proxyNameSuffix = createHash("sha256").update(identity).digest("hex").slice(0, 8);
    } catch {
      proxyNameSuffix = Math.random().toString(36).slice(2, 10);
    }
  }
  return `deepseek-remote-${proxyNameSuffix}`;
}

function frpcConfig(input: RemoteTunnelSettings) {
  return [
    `serverAddr = "${escapeTomlString(input.serverAddr)}"`,
    `serverPort = ${input.serverPort}`,
    `auth.token = "${escapeTomlString(input.token)}"`,
    "",
    "[[proxies]]",
    `name = "${relayProxyName()}"`,
    'type = "tcp"',
    'localIP = "127.0.0.1"',
    `localPort = ${input.localPort}`,
    `remotePort = ${input.remotePort}`,
    "",
  ].join("\n");
}

export function isPortConflict(output: string): boolean {
  const clean = output.replace(/\u001b\[[0-9;]*m/g, "");
  return (
    /already used/i.test(clean) ||
    /already exists/i.test(clean) ||
    /start proxy error/i.test(clean) ||
    /start error: proxy/i.test(clean)
  );
}

function extractFrpcError(output: string): string | null {
  const lines = output.split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].replace(/\u001b\[[0-9;]*m/g, "");
    const loginMatch = line.match(/login to the server failed: (.+)/);
    if (loginMatch) {
      return loginMatch[1].trim();
    }
    const connectMatch = line.match(/connect to server error: (.+)/);
    if (connectMatch) {
      return connectMatch[1].trim();
    }
  }
  return null;
}

async function ensureSettingsLoaded() {
  if (settingsLoaded) {
    return;
  }
  settingsLoaded = true;
  try {
    const parsed = RemoteTunnelSettingsSchema.safeParse(
      JSON.parse(await readFile(deepseekRemoteDataPath(settingsFileName), "utf8")),
    );
    if (parsed.success) {
      settings = parsed.data;
    }
  } catch {
    // No persisted settings yet.
  }
}

export async function getRemoteTunnelSettings(): Promise<RemoteTunnelSettings> {
  await ensureSettingsLoaded();
  return settings;
}

export async function saveRemoteTunnelSettings(
  input: UpdateRemoteTunnelSettingsRequest,
): Promise<RemoteTunnelSettings> {
  await ensureSettingsLoaded();
  settings = RemoteTunnelSettingsSchema.parse(input);
  const path = deepseekRemoteDataPath(settingsFileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  relayDebugLog("remote_tunnel.settings_saved", {
    enabled: settings.enabled,
    serverAddr: settings.serverAddr,
    serverPort: settings.serverPort,
    remotePort: settings.remotePort,
  });
  return settings;
}

export function createRemoteTunnelController(
  options: {
    frpcBinaryPath?: string;
    restartDelayMs?: number;
  } = {},
): RemoteTunnelController {
  const binaryPath = options.frpcBinaryPath ?? frpcBinaryPath();
  const restartDelayMs = options.restartDelayMs ?? 5_000;
  let child: ChildProcess | undefined;
  let stopping = false;
  // 记录被本进程主动停止（stopChild/退出钩子）的子进程，close 事件迟到时
  // 不能再误判为登录失败而触发重启循环。
  const intentionallyStopped = new WeakSet<ChildProcess>();
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let lastApplied: RemoteTunnelSettings | undefined;
  let lastError: string | null = null;
  let consecutiveFailures = 0;
  let portConflicts = 0;
  let restartPaused = false;
  let childOutputBuffer = "";
  let childStartedAt = 0;

  const hasBinary = () => existsSync(binaryPath);

  function clearRestartTimer() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = undefined;
    }
  }

  async function writeFrpcConfig(input: RemoteTunnelSettings) {
    const path = frpcConfigPath();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, frpcConfig(input), { mode: 0o600 });
  }

  let spawnInFlight = false;

  function waitForChildExit(proc: ChildProcess): Promise<void> {
    return new Promise<void>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode) {
        resolve();
        return;
      }
      const done = () => resolve();
      proc.once("exit", done);
      proc.once("error", done);
    });
  }

  async function startChild() {
    if (stopping || restartPaused || !hasBinary() || spawnInFlight) {
      return;
    }
    // 保证同一时刻只有一个 frpc 子进程。
    if (child && child.exitCode === null && !child.killed) {
      await stopChild();
    }
    spawnInFlight = true;
    try {
      await startChildSpawn();
    } finally {
      spawnInFlight = false;
    }
  }

  async function startChildSpawn() {
    if (stopping || restartPaused || !hasBinary()) {
      return;
    }
    let current = await getRemoteTunnelSettings();
    if (!current.enabled) {
      return;
    }
    if (!remotePortInRange(current.remotePort)) {
      await saveRemoteTunnelSettings({ ...current, remotePort: remotePortRange.start });
      current = await getRemoteTunnelSettings();
    }
    await writeFrpcConfig(current);
    childStartedAt = Date.now();
    childOutputBuffer = "";
    const childProcess = spawn(binaryPath, ["-c", frpcConfigPath()], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = childProcess;
    lastApplied = current;
    // 新一轮启动视为一次新的尝试，清掉上一次的残留错误（例如端口冲突换号后的提示）。
    lastError = null;
    relayDebugLog("remote_tunnel.frpc_started", {
      pid: childProcess.pid,
      serverAddr: current.serverAddr,
      serverPort: current.serverPort,
      remotePort: current.remotePort,
    });
    childProcess.stdout?.on("data", (chunk: Buffer) => {
      childOutputBuffer += String(chunk);
      relayDebugLog("remote_tunnel.frpc_stdout", {
        pid: childProcess.pid,
        data: String(chunk).slice(0, 400),
      });
    });
    childProcess.stderr?.on("data", (chunk: Buffer) => {
      childOutputBuffer += String(chunk);
      relayDebugLog("remote_tunnel.frpc_stderr", {
        pid: childProcess.pid,
        data: String(chunk).slice(0, 400),
      });
    });
    childProcess.on("error", (error) => {
      relayDebugLog("remote_tunnel.frpc_error", {
        pid: childProcess.pid,
        error: error.message,
      });
      if (child === childProcess) {
        child = undefined;
      }
      lastError = error.message;
      if (!stopping && !intentionallyStopped.has(childProcess)) {
        scheduleRestart(true);
      }
    });
    // 用 close 而不是 exit：等 stdout/stderr 管道全部关闭后再判断输出，
    // 避免 frpc 退出时日志还没刷完导致端口冲突误判。
    childProcess.on("close", (code, signal) => {
      const uptimeMs = Date.now() - childStartedAt;
      relayDebugLog("remote_tunnel.frpc_exited", {
        pid: childProcess.pid,
        code,
        signal,
        uptimeMs,
      });
      if (child === childProcess) {
        child = undefined;
      }
      if (stopping || intentionallyStopped.has(childProcess)) {
        return;
      }
      scheduleRestart(code !== 0 && uptimeMs < loginFailureUptimeMs);
    });
  }

  function scheduleRestart(loginFailed: boolean) {
    if (isPortConflict(childOutputBuffer)) {
      void (async () => {
        const current = await getRemoteTunnelSettings();
        const nextPort = current.remotePort + 1;
        if (nextPort > remotePortRange.end) {
          restartPaused = true;
          lastError = `远程端口 ${remotePortRange.start}-${remotePortRange.end} 已全部被占用`;
          relayDebugLog("remote_tunnel.ports_exhausted", { error: lastError });
          return;
        }
        await saveRemoteTunnelSettings({ ...current, remotePort: nextPort });
        portConflicts += 1;
        lastError = `远程端口 ${current.remotePort} 已被其他用户占用，自动切换为 ${nextPort}`;
        relayDebugLog("remote_tunnel.port_conflict", {
          fromPort: current.remotePort,
          toPort: nextPort,
          conflicts: portConflicts,
        });
        clearRestartTimer();
        restartTimer = setTimeout(() => void startChild(), 0);
      })();
      return;
    }
    if (loginFailed) {
      const parsed = childOutputBuffer ? extractFrpcError(childOutputBuffer) : null;
      lastError = parsed ?? lastError ?? "frpc 登录云端隧道服务器失败";
      consecutiveFailures += 1;
      if (consecutiveFailures >= maxConsecutiveFailures) {
        restartPaused = true;
        relayDebugLog("remote_tunnel.restart_paused", {
          error: lastError,
          consecutiveFailures,
        });
        return;
      }
      const backoffMs = Math.min(
        restartDelayMs * 2 ** (consecutiveFailures - 1),
        maxRestartBackoffMs,
      );
      clearRestartTimer();
      restartTimer = setTimeout(() => void startChild(), backoffMs);
      relayDebugLog("remote_tunnel.frpc_login_failed", {
        error: lastError,
        consecutiveFailures,
        nextRetryMs: backoffMs,
      });
      return;
    }
    consecutiveFailures = 0;
    lastError = null;
    clearRestartTimer();
    restartTimer = setTimeout(() => void startChild(), restartDelayMs);
  }

  async function stopChild() {
    stopping = true;
    clearRestartTimer();
    restartPaused = false;
    consecutiveFailures = 0;
    lastError = null;
    const current = child;
    child = undefined;
    if (current) {
      intentionallyStopped.add(current);
      if (current.exitCode === null && !current.killed) {
        current.kill();
      }
      // 等 SIGTERM 退出，1 秒后仍活着就 SIGKILL，然后等到真正退出再返回。
      await Promise.race([
        waitForChildExit(current),
        new Promise<void>((resolve) => {
          const forceKillTimer = setTimeout(() => {
            if (current.exitCode === null) {
              current.kill("SIGKILL");
            }
            resolve();
          }, 1_000);
          forceKillTimer.unref?.();
        }),
      ]);
      await waitForChildExit(current);
    }
    stopping = false;
  }

  return {
    async apply() {
      const current = await getRemoteTunnelSettings();
      const running = Boolean(child && child.exitCode === null && !child.killed);
      const configChanged = Boolean(
        current.enabled &&
        running &&
        lastApplied &&
        JSON.stringify(current) !== JSON.stringify(lastApplied),
      );
      if (!running) {
        // 方案A：隧道保持常开——只要配置存在就启动 frpc；不再因
        // enabled:false 停止已运行的隧道（彻底关闭请停止中继服务）。
        if (current.enabled) {
          restartPaused = false;
          consecutiveFailures = 0;
          lastError = null;
          await startChild();
        }
      } else if (configChanged) {
        // 配置变化（例如端口冲突自动换号）时重启 frpc。
        await stopChild();
        await startChild();
      }
    },
    async stop() {
      await stopChild();
    },
    getStatus(): RemoteTunnelStatus {
      const running = Boolean(child && child.exitCode === null && !child.killed);
      return {
        enabled: settings.enabled,
        running,
        pid: running && child ? (child.pid ?? null) : null,
        publicUrl:
          settings.enabled && settings.serverAddr
            ? `http://${settings.serverAddr}:${settings.remotePort}`
            : null,
        binaryPresent: hasBinary(),
        lastError,
      };
    },
  };
}
