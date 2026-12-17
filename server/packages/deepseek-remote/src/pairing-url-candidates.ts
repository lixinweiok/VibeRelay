import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";

export type ConnectUrlCandidate = {
  label: string;
  url: string;
};

export function getConnectUrlGuidance(url: string) {
  const host = parseUrlHost(url);
  if (!host) {
    return undefined;
  }

  if (isLocalhost(host) || isUnspecifiedHost(host)) {
    return "This address is only reachable from this computer. Use a same-Wi-Fi address or Tailscale for mobile pairing.";
  }

  if (isTailscaleHost(host)) {
    return "Using Tailscale. Keep Tailscale connected on both this computer and the phone.";
  }

  if (isPrivateIPv4Host(host) || isLocalIPv6Host(host)) {
    return "Using a local Wi-Fi/LAN address. Keep the phone and computer on the same network; if pairing is flaky, try Tailscale.";
  }

  return "Using a configured or public address. Make sure the phone can reach it before pairing.";
}

export function createPairingQrPayload(details: { serverPublicKey: string; serverUrls: string[] }) {
  const primaryServerUrl = details.serverUrls[0];
  if (!primaryServerUrl) {
    throw new Error("Pairing QR requires at least one server URL.");
  }

  const url = new URL("deepseek-remote://pair");
  url.searchParams.set("serverUrl", primaryServerUrl);
  url.searchParams.set("serverPublicKey", details.serverPublicKey);
  const hosts = compactCandidateHosts(primaryServerUrl, details.serverUrls);
  if (hosts.length > 0) {
    url.searchParams.set("h", hosts.join(","));
  }
  // 完整候选地址（含不同端口/协议的公网隧道地址）也写入二维码，
  // 客户端解析 serverUrls 后保存，外网首次使用远程控制无需先连同一 WiFi。
  if (details.serverUrls.length > 1) {
    url.searchParams.set("serverUrls", JSON.stringify(details.serverUrls));
  }
  return url.toString();
}

export function getConnectUrlCandidates(details: { listenUrl: string; port: number }) {
  const candidates = [
    ...tailscaleConnectUrlCandidates(details.port),
    ...localNetworkConnectUrlCandidates(details.port),
    { label: "Server", url: details.listenUrl },
  ];
  // 丢弃 0.0.0.0 / :: 这类监听占位地址，手机端永远无法连接。
  return dedupeCandidates(
    candidates.filter((candidate) => {
      const host = parseUrlHost(candidate.url);
      return host !== undefined && !isUnspecifiedHost(host);
    }),
  );
}

export function normalizeUrl(value: string | undefined) {
  if (!value) {
    return undefined;
  }

  const trimmed = value.trim().replace(/\/$/, "");
  if (!trimmed) {
    return undefined;
  }

  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString().replace(/\/$/, "")
      : undefined;
  } catch {
    return undefined;
  }
}

function tailscaleConnectUrlCandidates(port: number) {
  const status = getTailscaleStatus();
  const candidates: ConnectUrlCandidate[] = [];
  for (const ip of status?.Self?.TailscaleIPs ?? []) {
    if (ip.startsWith("100.") && ip.includes(".")) {
      candidates.push({ label: "Tailscale", url: `http://${ip}:${port}` });
    }
  }

  const dnsName = status?.Self?.DNSName?.replace(/\.$/, "");
  if (dnsName) {
    const servedUrl = getTailscaleServeHttpsUrl(dnsName, port);
    candidates.push({
      label: servedUrl ? "Tailscale Serve" : "Tailscale DNS",
      url: servedUrl ?? `http://${dnsName}:${port}`,
    });
  }

  for (const ip of status?.Self?.TailscaleIPs ?? []) {
    if (ip.includes(".")) {
      candidates.push({ label: "Tailscale", url: `http://${ip}:${port}` });
    }
  }

  return candidates;
}

function localNetworkConnectUrlCandidates(port: number) {
  const candidates: ConnectUrlCandidate[] = [];

  // 先放 IPv4：局域网里最快、安卓也认。
  const seen = new Set<string>();
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        seen.add(address.address);
        candidates.push({ label: name, url: `http://${address.address}:${port}` });
      }
    }
  }

  // 再放 Bonjour 主机名。DHCP 换 IP 时 IP 候选会失效，但这个名字不会变，
  // 而且客户端 isLocalWifiServerUrl 已经把 *.local 算作局域网地址。
  // 注意：iOS 原生解析 mDNS；安卓的系统解析器不处理 .local，那条会失败后
  // 落到别的候选（所以它排在 IP 后面，不拖慢安卓）。
  const host = bonjourHostName();
  if (host) {
    candidates.push({ label: "Bonjour", url: `http://${host}:${port}` });
  }

  return candidates;
}

/**
 * macOS 的 Bonjour 名是 `<LocalHostName>.local`，但它**不等于** `hostname()`。
 *
 * 本机实测：`os.hostname()` 返回 `MacBookPro`，拼出来 `macbookpro.local` 根本解析
 * 不出来，等于往候选里塞了个死地址；真正生效的名字只能从
 * `scutil --get LocalHostName` 拿（本机是 `localhost` → `localhost`，通）。
 */
function bonjourHostName(): string | undefined {
  const fromScutil = normalizeBonjourName(bonjourLocalHostName());
  if (fromScutil) {
    return fromScutil;
  }
  // 非 macOS、或 scutil 不可用时退回 hostname()：某些机器上它本身就是 Bonjour 名。
  try {
    return normalizeBonjourName(hostname());
  } catch {
    return undefined;
  }
}

/** macOS 的 Bonjour LocalHostName（`scutil --get LocalHostName`）；其它平台返回空串。 */
function bonjourLocalHostName(): string {
  if (process.platform !== "darwin") {
    return "";
  }
  try {
    return execFileSync("scutil", ["--get", "LocalHostName"], {
      encoding: "utf8",
      timeout: 2_000,
    }).trim();
  } catch {
    return "";
  }
}

function normalizeBonjourName(raw: string | undefined): string | undefined {
  const name = (raw ?? "").trim();
  if (!name) {
    return undefined;
  }
  const firstLabel = name.split(".")[0];
  if (!firstLabel || firstLabel === "localhost") {
    return undefined;
  }
  return name.endsWith(".local") ? name : `${firstLabel}.local`;
}

function dedupeCandidates(candidates: ConnectUrlCandidate[]) {
  const deduped = new Map<string, ConnectUrlCandidate>();
  for (const candidate of candidates) {
    const url = normalizeUrl(candidate.url);
    if (url && !deduped.has(url)) {
      deduped.set(url, { ...candidate, url });
    }
  }
  return [...deduped.values()];
}

function compactCandidateHosts(primaryServerUrl: string, serverUrls: string[]) {
  const primary = parseUrl(primaryServerUrl);
  if (!primary) {
    return [];
  }

  const hosts: string[] = [];
  for (const serverUrl of serverUrls.slice(1)) {
    const candidate = parseUrl(serverUrl);
    if (
      candidate &&
      candidate.protocol === primary.protocol &&
      candidate.port === primary.port &&
      !hosts.includes(candidate.hostname)
    ) {
      hosts.push(candidate.hostname);
    }
  }
  return hosts;
}

function parseUrl(url: string) {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function parseUrlHost(url: string) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function isLocalhost(host: string) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function isUnspecifiedHost(host: string) {
  return host === "0.0.0.0" || host === "::";
}

function isTailscaleHost(host: string) {
  return (
    host.endsWith(".ts.net") || host.endsWith(".beta.tailscale.net") || isTailscaleIPv4Host(host)
  );
}

function isPrivateIPv4Host(host: string) {
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) {
    return false;
  }
  return (
    octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 169 && octets[1] === 254)
  );
}

function isTailscaleIPv4Host(host: string) {
  const octets = host.split(".").map(Number);
  return octets.length === 4 && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

function isLocalIPv6Host(host: string) {
  const normalized = host.replace(/^\[/, "").replace(/\]$/, "");
  return (
    normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")
  );
}

/**
 * tailscale CLI 不一定在 PATH 上：官方 macOS 版装在
 * /Applications/Tailscale.app/Contents/MacOS/Tailscale，另外常见一个
 * /usr/local/bin/tailscale 软链，而 relay 的 PATH 常常只有
 * /opt/homebrew/bin:/usr/bin:/bin:... —— 只按 PATH 找的话，用户明明连上了
 * Tailscale，候选里也不会出现那个永远不变的 100.x 地址。
 */
function resolveTailscaleCli(): string | undefined {
  const configured = process.env.TAILSCALE_BIN?.trim();
  if (configured && existsSync(configured)) {
    return configured;
  }
  const candidates = [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
    "/usr/bin/tailscale",
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return "tailscale";
}

function getTailscaleStatus() {
  try {
    const cli = resolveTailscaleCli();
    if (!cli) {
      return undefined;
    }
    const output = execFileSync(cli, ["status", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    });
    const status = JSON.parse(output) as {
      BackendState?: string;
      Self?: {
        DNSName?: string;
        TailscaleIPs?: string[];
      };
    };
    // Tailscale 停止/未登录时 status --json 仍返回配置的 IP，但网卡上并不存在，
    // 必须等 BackendState 为 Running 才把 100.x 地址当作可连接候选。
    if (status.BackendState !== "Running") {
      return undefined;
    }
    return status;
  } catch {
    return undefined;
  }
}

function getTailscaleServeHttpsUrl(dnsName: string, port: number) {
  try {
    const output = execFileSync("tailscale", ["serve", "status", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    });
    const serveStatus = JSON.parse(output) as {
      TCP?: Record<string, { HTTPS?: boolean }>;
      Web?: Record<string, unknown>;
    };
    const portKey = String(port);
    const hostPort = `${dnsName}:${portKey}`;
    return serveStatus.TCP?.[portKey]?.HTTPS && serveStatus.Web?.[hostPort]
      ? `https://${hostPort}`
      : undefined;
  } catch {
    return undefined;
  }
}
