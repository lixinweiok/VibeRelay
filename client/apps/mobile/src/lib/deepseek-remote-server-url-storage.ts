import { createMMKV } from "react-native-mmkv";

const defaultServerUrl = "http://localhost:8787";
const serverUrlCandidatesStorageKey = "deepseek-remote.server-url-candidates";
const serverUrlStorageKey = "deepseek-remote.server-url";

export const deepseekRemoteStorage = createMMKV({ id: "deepseek-remote" });

export type DeepSeekRemoteServerUrlCandidate = {
  label: string;
  url: string;
};

export const fallbackDeepSeekRemoteServerUrl =
  process.env.EXPO_PUBLIC_DEEPSEEK_REMOTE_SERVER_URL?.replace(/\/$/, "") ?? defaultServerUrl;

export function getDeepSeekRemoteServerUrl() {
  return deepseekRemoteStorage.getString(serverUrlStorageKey) ?? fallbackDeepSeekRemoteServerUrl;
}

export function getDeepSeekRemoteServerUrlCandidates(): DeepSeekRemoteServerUrlCandidate[] {
  return serverUrlCandidatesFromUrls([
    getDeepSeekRemoteServerUrl(),
    ...readStoredServerUrlCandidates(),
  ]);
}

export function setDeepSeekRemoteServerUrl(url: string) {
  const normalizedUrl = normalizeServerUrl(url);
  deepseekRemoteStorage.set(serverUrlStorageKey, normalizedUrl);
  return normalizedUrl;
}

export function clearDeepSeekRemoteServerUrlState() {
  deepseekRemoteStorage.remove(serverUrlStorageKey);
  deepseekRemoteStorage.remove(serverUrlCandidatesStorageKey);
}

/**
 * 用服务器最新上报的局域网候选刷新本地列表，同时**保留**隧道之类的非局域网候选。
 *
 * `saveDeepSeekRemoteServerUrlCandidates` 是整体覆盖的：直接拿一批局域网地址去
 * 覆盖，会把配对时存下的隧道地址一起冲掉，出门（不在同一 WiFi）就没得用了。
 * 设置页那条老流程就是这么丢的，所以两边统一走这个函数。
 *
 * @param localUrls - 服务器当前上报的局域网候选（含 `*.local`）。
 * @returns 合并去重后的完整候选列表。
 */
export function refreshLocalServerUrlCandidates(localUrls: string[]) {
  const keptRemoteUrls = getDeepSeekRemoteServerUrlCandidates()
    .map((candidate) => candidate.url)
    .filter((url) => !isLocalWifiServerUrl(url));
  const merged = dedupeServerUrls([...localUrls, ...keptRemoteUrls]);
  if (merged.length > 0) {
    saveDeepSeekRemoteServerUrlCandidates(merged);
  }
  return merged;
}

export function saveDeepSeekRemoteServerUrlCandidates(urls: string[]) {
  deepseekRemoteStorage.set(serverUrlCandidatesStorageKey, JSON.stringify(dedupeServerUrls(urls)));
}

export function normalizeServerUrl(url: string) {
  const trimmed = url.trim().replace(/\/$/, "");
  if (!trimmed) {
    throw new Error("服务器地址为空。");
  }

  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Server URL must start with http:// or https://.");
  }

  return parsed.toString().replace(/\/$/, "");
}

export function dedupeServerUrls(urls: string[]) {
  const deduped = new Set<string>();
  for (const url of urls) {
    try {
      const normalized = normalizeServerUrl(url);
      const host = new URL(normalized).hostname.toLowerCase();
      // 0.0.0.0 / :: 是服务端的监听占位地址，手机永远连不上，直接丢弃。
      if (host === "0.0.0.0" || host === "::") {
        continue;
      }
      deduped.add(normalized);
    } catch {
      continue;
    }
  }
  return [...deduped];
}

export function isPrivateIPv4Host(host: string) {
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

export function isCarrierGradePrivateIPv4Host(host: string) {
  const octets = host.split(".").map(Number);
  return octets.length === 4 && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

export function isLocalIPv6Host(host: string) {
  const normalized = host.replace(/^\[/, "").replace(/\]$/, "");
  return (
    normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")
  );
}

/** 判断一个服务器地址是否是本地 WiFi/局域网地址。 */
export function isLocalWifiServerUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local") ||
      isPrivateIPv4Host(host) ||
      isLocalIPv6Host(host)
    );
  } catch {
    return false;
  }
}

function readStoredServerUrlCandidates() {
  const stored = deepseekRemoteStorage.getString(serverUrlCandidatesStorageKey);
  if (!stored) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((url): url is string => typeof url === "string")
      : [];
  } catch {
    return [];
  }
}

function serverUrlCandidatesFromUrls(urls: string[]): DeepSeekRemoteServerUrlCandidate[] {
  return dedupeServerUrls(urls).map((url) => ({
    label: serverUrlCandidateLabel(url),
    url,
  }));
}

function serverUrlCandidateLabel(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return "本地 WiFi 控制";
    }
    if (host.endsWith(".local")) {
      return "本地 WiFi 控制";
    }
    if (host.endsWith(".ts.net") || host.endsWith(".beta.tailscale.net")) {
      return "远程控制";
    }
    if (isCarrierGradePrivateIPv4Host(host)) {
      return "远程控制";
    }
    if (isPrivateIPv4Host(host) || isLocalIPv6Host(host)) {
      return "本地 WiFi 控制";
    }
    return "远程控制";
  } catch {
    return "远程控制";
  }
}
