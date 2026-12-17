import { serve } from "@hono/node-server";
import { fromByteArray, toByteArray } from "base64-js";
import { createHash, randomBytes } from "node:crypto";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import pc from "picocolors";
import qrcode from "qrcode-terminal";

import { createApp } from "./app.js";
import { CodexAppServerClient } from "./app-server.js";
import {
  resolveCodexAppServerMode,
  resolveCodexSharedAppServerRemoteAddress,
} from "./codex-binary.js";
import {
  dashboardUrl,
  isDashboardAutoOpenEnabled,
  openDashboardWhenReady,
} from "./dashboard-opener.js";
import { isRelayDebugEnabled, relayDebugLog } from "./debug-log.js";
import {
  createPairingQrPayload,
  getConnectUrlCandidates,
  getConnectUrlGuidance,
  type ConnectUrlCandidate,
} from "./pairing-url-candidates.js";
import { createTursoPairingSessionStore } from "./pairing-store.js";
import { createRemoteTunnelController } from "./remote-tunnel.js";
import { deepseekRemoteDataPath, legacyDeepSeekRemoteDataPath } from "./paths.js";
import { writePairingQrImage } from "./qr-image.js";
import { createFileRuntimePreferencesStore } from "./preferences-store.js";
import {
  createServerIdentity,
  createServerIdentityFromPrivateKey,
  type ServerIdentity,
} from "./secure-transport.js";

const port = Number(process.env.PORT ?? 8787);
const hostname = process.env.HOST ?? "0.0.0.0";
const dangerouslyAutoApprove = process.env.DEEPSEEK_REMOTE_DANGEROUSLY_AUTO_APPROVE === "1";
const serverIdentity = await getServerIdentity();
const approvalSecret = await getApprovalSecret();
const debugLogPath = isRelayDebugEnabled()
  ? (process.env.DEEPSEEK_REMOTE_DEBUG_LOG_PATH ?? (await prepareDeepSeekRemoteDataPath("debug.log")))
  : undefined;
if (debugLogPath) {
  process.env.DEEPSEEK_REMOTE_DEBUG_LOG_PATH = debugLogPath;
  relayDebugLog("relay.debug.enabled", { debugLogPath, pid: process.pid });
}
const colors = pc.createColors(!process.env.NO_COLOR && process.env.TERM !== "dumb");
const color = {
  brand: colors.cyan,
  code: colors.yellow,
  command: colors.green,
  event: colors.magenta,
  muted: colors.gray,
  prompt: colors.cyan,
  url: colors.blue,
};
const npxCommand = "deepseek-remote";

const sessionStore = await createTursoPairingSessionStore(
  process.env.DEEPSEEK_REMOTE_AUTH_DB_PATH ??
    (await prepareDeepSeekRemoteDataPath("auth.db", ["auth.db-shm", "auth.db-wal"])),
);
const preferencesStore = createFileRuntimePreferencesStore(
  process.env.DEEPSEEK_REMOTE_PREFERENCES_PATH ?? (await prepareDeepSeekRemoteDataPath("preferences.json")),
);
const appServerMode = resolveCodexAppServerMode();
const relayAppServer =
  appServerMode.mode === "socket"
    ? new CodexAppServerClient({
        mode: appServerMode,
        onStartupFallback: (error) => {
          logRuntimeEvent(
            "Fallback",
            `Shared app-server unavailable; continuing with a private app-server (${error.message}).`,
          );
        },
      })
    : undefined;
if (relayAppServer) {
  // Codex CLI 缺失时 initialize() 会失败。以前这里没兜住，进程会直接崩，
  // 导致整个服务端连管理网页都起不来；改成降级继续，让失败在使用时可见。
  await relayAppServer.initialize().catch((error: unknown) => {
    logRuntimeEvent(
      "Degraded",
      `Codex app-server unavailable; continuing without it (${
        error instanceof Error ? error.message : String(error)
      }). Install Codex CLI with: npm install -g @openai/codex`,
    );
  });
  process.once("SIGINT", () => stopRelayAppServer(130));
  process.once("SIGTERM", () => stopRelayAppServer(143));
  process.once("exit", () => {
    relayAppServer.close();
    // 退出时停掉 frpc 隧道，避免每次重启都残留一个无人管理的 frpc 进程。
    void remoteTunnelController.stop();
  });
}

const dashboardListenUrl = `http://${hostname}:${port}`;
const dashboardConnectUrlCandidates = getConnectUrlCandidates({
  listenUrl: dashboardListenUrl,
  port,
});
const dashboardConnectUrl = dashboardConnectUrlCandidates[0]?.url ?? dashboardListenUrl;
const dashboardConnectUrls = dashboardConnectUrlCandidates.map((candidate) => candidate.url);
const remoteTunnelController = createRemoteTunnelController();

await remoteTunnelController.apply();

/**
 * 当前该对外公布的配对信息 —— **每次现算**。
 *
 * 以前这里只在启动时算一次，写进 `server-state.json` 之后就不再更新。电脑重新
 * 拿到 DHCP 租约（换 IP）后，`viberelay qr` 和管理页上的二维码还是旧地址，扫码
 * 必失败；而手机又连不上 relay 问不到新地址，就成了死锁。候选地址必须跟着网卡走。
 */
function currentPairingState() {
  const candidates = getConnectUrlCandidates({ listenUrl: dashboardListenUrl, port });
  const urls = candidates.map((candidate) => candidate.url);
  // 远程隧道公网地址也作为配对候选写入二维码，手机端保存后
  // 在外网无需先连同一 WiFi 即可切换远程控制。
  const publicUrl = remoteTunnelController.getStatus().publicUrl;
  const urlsWithTunnel = publicUrl ? [...urls, publicUrl] : urls;
  const connectUrl = candidates[0]?.url ?? dashboardListenUrl;
  return {
    connectUrl,
    connectUrlCandidates: candidates,
    pairingPayload: createPairingQrPayload({
      serverPublicKey: serverIdentity.publicKey,
      serverUrls: urlsWithTunnel.length > 0 ? urlsWithTunnel : [connectUrl],
    }),
  };
}

serve(
  {
    fetch: createApp({
      appServer: relayAppServer,
      connectUrl: dashboardConnectUrl,
      connectUrlCandidates: dashboardConnectUrls,
      // 现算：IP 变了之后 /v1/status 立刻就能把新地址告诉手机。
      connectUrlCandidatesProvider: () => [
        ...getConnectUrlCandidates({ listenUrl: dashboardListenUrl, port }).map(
          (candidate) => candidate.url,
        ),
        ...(() => {
          const publicUrl = remoteTunnelController.getStatus().publicUrl;
          return publicUrl ? [publicUrl] : [];
        })(),
      ],
      remoteTunnel: remoteTunnelController,
      pairing: {
        approvalSecret,
        dangerouslyAutoApprove,
        serverIdentity,
        createClientToken: () => randomBytes(32).toString("base64url"),
        hashClientToken,
        sessions: sessionStore,
        onPaired: ({ clientName, tokenCount }) => {
          const name = clientName ? ` from ${clientName}` : "";
          logRuntimeEvent(
            "Paired",
            `Mobile client connected${name}; ${formatClientCount(tokenCount)} active.`,
          );
        },
        onPairAttempt: ({ remoteAddress }) => {
          logRuntimeEvent(
            "Pairing",
            `Handshake received${remoteAddress ? ` from ${remoteAddress}` : ""}.`,
          );
        },
        onPairApprovalRequested: ({ clientName }) => {
          const name = clientName ? ` from ${clientName}` : "";
          logRuntimeEvent(
            "Approval",
            `Pairing approval requested${name}. Use the code shown in the mobile app to approve locally.`,
          );
        },
        onPairApproved: ({ clientName }) => {
          const name = clientName ? ` for ${clientName}` : "";
          logRuntimeEvent(
            "Approved",
            `Pairing request approved${name}. Waiting for secure session pickup.`,
          );
        },
        onPairingsCleared: ({ pendingPairingsCleared, sessionsCleared }) => {
          logRuntimeEvent(
            "Cleared",
            `Signed out ${sessionsCleared} mobile session${sessionsCleared === 1 ? "" : "s"} and removed ${pendingPairingsCleared} pending pairing request${pendingPairingsCleared === 1 ? "" : "s"}.`,
          );
        },
        onTokenRefreshed: ({ clientName, tokenCount }) => {
          const name = clientName ? ` for ${clientName}` : "";
          logRuntimeEvent(
            "Refreshed",
            `Mobile session rotated${name}; ${formatClientCount(tokenCount)} active.`,
          );
        },
      },
      pairingQrPayload: () => currentPairingState().pairingPayload,
      preferences: preferencesStore,
    }).fetch,
    hostname,
    port,
  },
  (info) => {
    const listenUrl = dashboardListenUrl;

    /**
     * 写一次状态文件，且只在候选地址真的变了时才重写。
     * DHCP 换 IP 后 30 秒内 `viberelay qr` 就能给出新地址，不再是死地址。
     */
    let lastStateSignature = "";
    const writeCurrentServerState = () => {
      const { connectUrl, connectUrlCandidates, pairingPayload } = currentPairingState();
      const signature = `${connectUrl}|${pairingPayload}`;
      if (signature === lastStateSignature) {
        return;
      }
      lastStateSignature = signature;
      void writeServerState({
        connectUrl,
        connectUrlCandidates,
        host: hostname,
        listenUrl,
        pairingPayload,
        port: info.port,
      });
    };

    writeCurrentServerState();
    const stateRefreshTimer = setInterval(writeCurrentServerState, 30_000);
    stateRefreshTimer.unref?.();

    const { connectUrl, connectUrlCandidates, pairingPayload } = currentPairingState();
    void writeBackgroundPid();
    if (debugLogPath) {
      logRuntimeEvent("Debug", `Writing diagnostics to ${debugLogPath}`);
      relayDebugLog("relay.started", {
        connectUrl,
        connectUrlCandidates,
        listenUrl,
        port: info.port,
        workspacePath: process.env.DEEPSEEK_REMOTE_WORKSPACE_PATH ?? process.cwd(),
      });
    }
    console.log("");
    qrcode.generate(pairingPayload, { small: true });
    void writePairingQrImage(pairingPayload)
      .then((qrImagePath) => {
        console.log(`QR 图片（Windows 终端字符二维码可能显示错乱，请用图片扫码）: ${qrImagePath}`);
      })
      .catch(() => undefined);
    console.log(
      formatStartupInstructions({
        connectUrl,
        connectUrlCandidates,
        dangerouslyAutoApprove,
        listenUrl,
        pairingPayload,
        port: info.port,
        sharedAppServerRemoteAddress:
          relayAppServer?.appServerMode === "socket"
            ? resolveCodexSharedAppServerRemoteAddress()
            : undefined,
      }),
    );
    maybeOpenDashboard(info.port);
  },
);

/**
 * 打包成单文件可执行后双击即用：服务监听成功再把管理网页推到默认浏览器。
 * 轮询等待端口可访问，避免打开一个连接被拒的空白页。
 */
function maybeOpenDashboard(activePort: number) {
  if (!isDashboardAutoOpenEnabled()) {
    return;
  }

  const url = dashboardUrl(activePort, hostname);
  void openDashboardWhenReady(url).then((result) => {
    if (result.kind === "opened") {
      logRuntimeEvent("Dashboard", `Opened ${result.url} in the default browser.`);
      return;
    }
    if (result.kind === "timeout") {
      logRuntimeEvent("Dashboard", `Timed out waiting for ${result.url}; open it manually.`);
    }
  });
}

function stopRelayAppServer(exitCode: number) {
  relayAppServer?.close();
  process.exit(exitCode);
}

function formatStartupInstructions(details: {
  connectUrl: string;
  connectUrlCandidates: ConnectUrlCandidate[];
  dangerouslyAutoApprove: boolean;
  listenUrl: string;
  pairingPayload: string;
  port: number;
  sharedAppServerRemoteAddress?: string;
}) {
  const lines = [
    `${color.prompt("›")} Scan the QR code above to pair ${color.brand("DeepSeek Remote mobile")}.`,
    "",
    `${color.prompt("›")} Mobile: ${color.url(details.connectUrl)}`,
    ...formatConnectUrlGuidance(details.connectUrl),
    ...formatConnectUrlCandidates(details.connectUrlCandidates),
    `${color.prompt("›")} Server: ${color.muted(details.listenUrl)}`,
    "",
    `${color.prompt("›")} Pairing: ${color.url(details.pairingPayload)}`,
    ...(details.sharedAppServerRemoteAddress
      ? [
          "",
          `${color.prompt("›")} Terminal: ${color.command(`codex resume --remote ${details.sharedAppServerRemoteAddress}`)}`,
          `  ${color.muted("Connect through the shared Codex app-server to follow and steer the same live sessions.")}`,
        ]
      : []),
    "",
    `${color.prompt("›")} Commands`,
    `  ${color.command(npxCommand)}              Start and print a pairing QR`,
    `  ${color.command(`${npxCommand} --bg`)}         Start in the background`,
    `  ${color.command(`${npxCommand} stop`)}         Stop the background relay`,
    `  ${color.command(`${npxCommand} qr`)}           Print this QR again`,
    `  ${color.command(`${npxCommand} approve <code>`)} Approve a device`,
    "",
    details.dangerouslyAutoApprove
      ? `${color.prompt("›")} Pairing requests will be auto-approved.`
      : `${color.prompt("›")} Waiting for pairing requests`,
    details.dangerouslyAutoApprove
      ? `${color.prompt("›")} Disable this for normal use.`
      : `${color.prompt("›")} Approve a device with ${color.command(
          formatApprovalCommand("<code>", details.port),
        )}`,
  ];
  return ["", ...lines, ""].join("\n");
}

function formatConnectUrlGuidance(connectUrl: string) {
  const guidance = getConnectUrlGuidance(connectUrl);
  return guidance ? [`${color.prompt("›")} Network: ${guidance}`] : [];
}

function formatConnectUrlCandidates(candidates: ConnectUrlCandidate[]) {
  if (candidates.length <= 1) {
    return [];
  }

  return [
    `${color.prompt("›")} QR includes ${candidates.length} candidate addresses; the app will use the first reachable one.`,
    ...candidates
      .slice(1)
      .map((candidate) => `  ${color.muted(candidate.label)} ${color.url(candidate.url)}`),
  ];
}

function logRuntimeEvent(label: string, message: string) {
  console.log(`${color.prompt("›")} ${color.event(label.padEnd(8))} ${message}`);
}

function formatClientCount(tokenCount: number) {
  return `${tokenCount} client${tokenCount === 1 ? "" : "s"}`;
}

function hashClientToken(token: string) {
  return createHash("sha256").update(token).digest("base64url");
}

async function getApprovalSecret() {
  if (process.env.DEEPSEEK_REMOTE_APPROVAL_SECRET) {
    return process.env.DEEPSEEK_REMOTE_APPROVAL_SECRET;
  }

  const path = await prepareDeepSeekRemoteDataPath("approval-secret");
  try {
    return (await readFile(path, "utf8")).trim();
  } catch {
    const secret = randomBytes(32).toString("base64url");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${secret}\n`, { mode: 0o600 });
    return secret;
  }
}

async function getServerIdentity(): Promise<ServerIdentity> {
  const path = await prepareDeepSeekRemoteDataPath("server-identity-key");
  try {
    return createServerIdentityFromPrivateKey(toByteArray((await readFile(path, "utf8")).trim()));
  } catch {
    const identity = createServerIdentity();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${fromByteArray(identity.privateKey)}\n`, { mode: 0o600 });
    return identity;
  }
}

async function writeServerState(details: {
  connectUrl: string;
  connectUrlCandidates: ConnectUrlCandidate[];
  host: string;
  listenUrl: string;
  pairingPayload: string;
  port: number;
}) {
  const path = deepseekRemoteDataPath("server-state.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(details)}\n`, { mode: 0o600 });
}

async function prepareDeepSeekRemoteDataPath(fileName: string, companionFileNames: string[] = []) {
  const targetPath = deepseekRemoteDataPath(fileName);
  const legacyPath = legacyDeepSeekRemoteDataPath(fileName);
  if (targetPath !== legacyPath) {
    await copyLegacyFileIfTargetMissing(legacyPath, targetPath);
    for (const companionFileName of companionFileNames) {
      await copyLegacyFileIfTargetMissing(
        legacyDeepSeekRemoteDataPath(companionFileName),
        deepseekRemoteDataPath(companionFileName),
      );
    }
  }
  return targetPath;
}

async function copyLegacyFileIfTargetMissing(legacyPath: string, targetPath: string) {
  await access(targetPath).catch(async () => {
    await mkdir(dirname(targetPath), { recursive: true });
    await copyFile(legacyPath, targetPath).catch(() => undefined);
  });
}

async function writeBackgroundPid() {
  const path = process.env.DEEPSEEK_REMOTE_PID_PATH;
  if (!path) {
    return;
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${process.pid}\n`, { mode: 0o600 });
}

function formatApprovalCommand(approvalCode: string, activePort: number) {
  return activePort === 8787
    ? `${npxCommand} approve ${approvalCode}`
    : `PORT=${activePort} ${npxCommand} approve ${approvalCode}`;
}
