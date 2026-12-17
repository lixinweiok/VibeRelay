import * as Network from "expo-network";

import {
  dedupeServerUrls,
  getDeepSeekRemoteServerUrl,
} from "@/lib/deepseek-remote-server-url-storage";

/**
 * 连不上时，扫描手机当前所在的 /24 网段找 relay。
 *
 * 为什么需要它：手机只记得「上次配对时」的地址。电脑重新拿到 DHCP 租约（换了 IP）
 * 之后，旧地址就变成死地址，而手机又连不上 relay、问不到新地址 —— 死锁。
 * 这里主动去网段里找，谁回 `/v1/version` 的 401（带 relay 标记）就是它。
 *
 * 只在**手机当前网段**扫，不扫记忆里的旧网段：跨网段时扫了也没用，那是隧道的事。
 */

export const RELAY_DEFAULT_PORT = 8787;

/**
 * 一个「断线周期」内最多扫几次。聊天页每 5 秒轮询一次，不限制就会变成每 5 秒往
 * 254 个地址发请求 —— 费电、发热，路由器/防火墙那边也会很难看。
 */
export const MAX_RELAY_SCANS_PER_OUTAGE = 3;

/** 两次扫描之间的最小间隔。 */
export const MIN_RELAY_SCAN_INTERVAL_MS = 30_000;

/** 单个地址的探测超时。relay 就在同网段，通常几毫秒就回。 */
const PROBE_TIMEOUT_MS = 400;

/** 并发数：254 / 64 = 4 批，配合 400ms 超时，最坏约 1.6 秒。 */
const PROBE_CONCURRENCY = 64;

/** 整轮扫描的总预算，超时就用已经找到的结果。 */
const SCAN_BUDGET_MS = 2500;

/** 只有响应里带这个标记的 401 才算「这是我们的 relay」，别把别的 8787 服务认成它。 */
const RELAY_RESPONSE_MARKER = "DeepSeek Remote";

let scansUsed = 0;
let lastScanAt = 0;

/** 现在允许扫吗？（次数还有 + 距上次够久） */
export function canScanForRelayNow(now = Date.now()): boolean {
  if (scansUsed >= MAX_RELAY_SCANS_PER_OUTAGE) {
    return false;
  }
  return now - lastScanAt >= MIN_RELAY_SCAN_INTERVAL_MS;
}

/** 记一笔扫描，占用一次配额。 */
export function noteRelayScan(now = Date.now()): void {
  scansUsed += 1;
  lastScanAt = now;
}

/** 连上一次就重置，下次断线又是完整的 {@link MAX_RELAY_SCANS_PER_OUTAGE} 次机会。 */
export function resetRelayScanBudget(): void {
  scansUsed = 0;
  lastScanAt = 0;
}

/** 只对私有 IPv4 取前三段（/24）。公网地址、IPv6、link-local 都不扫。 */
export function privateIpv4SubnetPrefix(ip: string | undefined | null): string | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec((ip ?? "").trim());
  if (!match) {
    return undefined;
  }
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((octet) => octet > 255)) {
    return undefined;
  }
  const [first, second, third] = octets as [number, number, number, number];
  const isPrivate =
    first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  return isPrivate ? `${first}.${second}.${third}` : undefined;
}

async function currentDeviceSubnetPrefix(): Promise<string | undefined> {
  try {
    const ip = await Network.getIpAddressAsync();
    const prefix = privateIpv4SubnetPrefix(typeof ip === "string" ? ip : undefined);
    if (prefix) {
      return prefix;
    }
  } catch {
    // 拿不到本机 IP（权限、模拟器、只有 IPv6）时退到下面的兜底。
  }
  // 兜底：用当前服务器地址的网段。取不到本机 IP 时这是最接近「当前网段」的猜测。
  return privateIpv4SubnetPrefix(new URL(getDeepSeekRemoteServerUrl()).hostname);
}

async function probeRelay(baseUrl: string, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/v1/version`, { signal: controller.signal });
    if (response.status !== 401 && response.status !== 200) {
      return false;
    }
    const text = await response.text().catch(() => "");
    return text.includes(RELAY_RESPONSE_MARKER);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export type RelayScanOptions = {
  port?: number;
  /** 只给测试用：直接指定要扫的 /24 前三段。 */
  subnetPrefix?: string;
  probeTimeoutMs?: number;
  concurrency?: number;
  totalBudgetMs?: number;
};

/**
 * 扫当前 /24 网段找 relay，返回找到的 base URL（通常 0 或 1 个）。
 * 命中一个就停，不会把整段扫完。
 */
export async function scanForRelayOnLocalNetwork(options: RelayScanOptions = {}): Promise<string[]> {
  const port = options.port ?? RELAY_DEFAULT_PORT;
  const prefix = options.subnetPrefix ?? (await currentDeviceSubnetPrefix());
  if (!prefix) {
    return [];
  }

  const deadline = Date.now() + (options.totalBudgetMs ?? SCAN_BUDGET_MS);
  const probeTimeoutMs = options.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency ?? PROBE_CONCURRENCY);

  const hosts: string[] = [];
  for (let octet = 1; octet <= 254; octet += 1) {
    hosts.push(`${prefix}.${octet}`);
  }

  const found: string[] = [];
  let cursor = 0;
  let hit = false;

  const worker = async (): Promise<void> => {
    while (!hit && cursor < hosts.length) {
      if (Date.now() > deadline) {
        return;
      }
      const host = hosts[cursor];
      cursor += 1;
      if (!host) {
        return;
      }
      const url = `http://${host}:${port}`;
      if (await probeRelay(url, probeTimeoutMs)) {
        found.push(url);
        hit = true;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, hosts.length) }, worker));
  return dedupeServerUrls(found);
}
