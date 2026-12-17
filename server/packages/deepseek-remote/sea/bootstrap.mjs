/**
 * 单文件可执行（Node SEA）启动引导。
 *
 * 职责（全部同步，必须在应用本体求值之前完成）：
 *   1. 把内嵌 payload（原生 .node / 协作模式模板 / frpc / package.json）
 *      自解压到用户数据目录
 *   2. 把 frpc 就位到 deepseekRemoteDataPath("bin/frpc")，让 remote-tunnel 无需改动
 *   3. 打补丁让 require() 能从解压目录解析原生包
 *   4. 设置 DEEPSEEK_REMOTE_SEA / DEEPSEEK_REMOTE_RUNTIME_DIR 等环境变量
 *
 * 只依赖 node: 内置模块，保证 esbuild 单文件打包后仍是自包含的。
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import Module, { createRequire } from "node:module";
import { arch, homedir, platform } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import sea from "node:sea";
import { gunzipSync } from "node:zlib";

import { decodePayload } from "./payload.mjs";

// 构建脚本通过 esbuild define 注入真实版本号；脱离单文件运行时回退到 dev。
const BUILD_TAG = typeof __RELAY_BUILD_TAG__ === "string" ? __RELAY_BUILD_TAG__ : "dev";
const PAYLOAD_ASSET_KEY = "relay-payload.bin.gz";

export const seaRuntimeDirectory = resolveSeaRuntime();

function resolveSeaRuntime() {
  if (!sea.isSea()) {
    return undefined;
  }

  const directory = join(dataRoot(), "runtime", BUILD_TAG);
  const markerPath = join(directory, ".ready");
  if (!existsSync(markerPath)) {
    extractPayload(directory);
    pruneStaleRuntimes(directory);
  }
  installFrpc(directory);
  linkCodexCli(directory);
  return directory;
}

/**
 * @openai/codex-sdk 的 findCodexPath() 用 createRequire(import.meta.url) 解析
 * `@openai/codex/package.json`，而单文件可执行里 import.meta.url 就是可执行文件本身，
 * 于是它只会从可执行文件所在目录往上找 node_modules——用户机器上通常不存在。
 *
 * 这里把系统上已装的 Codex（npm 全局 / Homebrew / nvm 等）以符号链接接进自解压目录，
 * 让那套解析重新成立，payload 因此不需要内嵌 300+ MB 的 Codex CLI。
 * 用户没装 Codex 时不链接，由上层降级处理。
 */
function linkCodexCli(runtimeDirectory) {
  try {
    const packagesDirectory = join(runtimeDirectory, "node_modules");
    const platformPackage = `@openai/codex-${platform()}-${arch()}`;
    const platformPackageDirectory = join(packagesDirectory, ...platformPackage.split("/"));
    if (existsSync(join(platformPackageDirectory, "package.json"))) {
      return;
    }

    const sourceRoot = findCodexNodeModules(platformPackage);
    if (!sourceRoot) {
      return;
    }

    mkdirSync(join(packagesDirectory, "@openai"), { recursive: true });
    linkDirectory(join(sourceRoot, "@openai", "codex"), join(packagesDirectory, "@openai", "codex"));
    linkDirectory(join(sourceRoot, ...platformPackage.split("/")), platformPackageDirectory);
  } catch {
    // 链接失败不影响启动，只是 Codex SDK 那条路会降级。
  }
}

function linkDirectory(source, target) {
  if (existsSync(target) || !existsSync(source)) {
    return;
  }
  try {
    symlinkSync(source, target, platform() === "win32" ? "junction" : "dir");
  } catch {
    // 忽略：可能是权限或跨卷问题
  }
}

/**
 * 找同时含 @openai/codex 与当前平台包的 node_modules 根目录。
 * 先按 PATH 上的 codex 可执行文件反推，再退回常见全局安装位置。
 */
function findCodexNodeModules(platformPackage) {
  const candidates = new Set();
  const executableNames = platform() === "win32" ? ["codex.exe", "codex.cmd", "codex"] : ["codex"];
  const executables = [];

  const configured = process.env.CODEX_BIN?.trim();
  if (configured) {
    executables.push(configured);
  }
  for (const entry of (process.env.PATH ?? "").split(delimiter)) {
    if (!entry) {
      continue;
    }
    for (const name of executableNames) {
      const candidate = join(entry, name);
      if (existsSync(candidate)) {
        executables.push(candidate);
      }
    }
  }

  for (const executable of executables) {
    let real = executable;
    try {
      real = realpathSync(executable);
    } catch {
      // 用原始路径继续
    }

    // <nm>/@openai/codex/bin/codex.js 或 <nm>/@openai/codex-<plat>/vendor/...
    const codexIndex = real.lastIndexOf(`${sep}@openai${sep}codex${sep}`);
    if (codexIndex > 0) {
      candidates.add(real.slice(0, codexIndex));
    }
    const nodeModulesMarker = `${sep}node_modules${sep}`;
    const nodeModulesIndex = real.lastIndexOf(nodeModulesMarker);
    if (nodeModulesIndex > 0) {
      candidates.add(real.slice(0, nodeModulesIndex + `${sep}node_modules`.length));
    }

    // <prefix>/bin/codex → <prefix>/lib/node_modules（POSIX）或 <prefix>/node_modules（Windows）
    const prefix = dirname(dirname(real));
    candidates.add(join(prefix, "node_modules"));
    candidates.add(join(prefix, "lib", "node_modules"));
  }

  for (const candidate of candidates) {
    const hasCodex = existsSync(join(candidate, "@openai", "codex", "package.json"));
    const hasPlatform = existsSync(join(candidate, ...platformPackage.split("/"), "package.json"));
    if (hasCodex && hasPlatform) {
      return candidate;
    }
  }

  return undefined;
}

/** 保留的自解压目录份数（含当前这份）。 */
const runtimeKeepCount = (() => {
  const configured = Number(process.env.DEEPSEEK_REMOTE_RUNTIME_KEEP);
  return Number.isInteger(configured) && configured > 0 ? configured : 3;
})();

/**
 * 清理旧的自解压目录。目录名是「版本 + 平台 + 内容哈希」，所以每次内容变更都会
 * 换一个新目录；只有数量上限、没有时间上限的话，高频发版会把用户的盘堆起来
 * （实测两天十个版本 → 13 份 × 28 MB = 347 MB）。
 *
 * 规则：当前这份永远保留，另外最多再留 runtimeKeepCount - 1 份最新的；
 * 仍然顺带清掉超过 7 天的。只动 runtime/ 下的目录，best-effort。
 */
function pruneStaleRuntimes(currentDirectory) {
  const runtimeRoot = dirname(currentDirectory);
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const current = resolve(currentDirectory);

  try {
    const candidates = readdirSync(runtimeRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const path = join(runtimeRoot, entry.name);
        return { path, mtimeMs: statSync(path).mtimeMs };
      })
      .sort((left, right) => right.mtimeMs - left.mtimeMs);

    let kept = 0;
    for (const candidate of candidates) {
      if (resolve(candidate.path) === current) {
        kept += 1;
        continue;
      }
      kept += 1;
      const beyondKeepCount = kept > runtimeKeepCount;
      const expired = candidate.mtimeMs < cutoff;
      if (!beyondKeepCount && !expired) {
        continue;
      }
      rmSync(candidate.path, { recursive: true, force: true });
    }
  } catch {
    // 清理失败不影响启动
  }
}

function dataRoot() {
  const configuredHome = process.env.DEEPSEEK_REMOTE_HOME?.trim();
  if (configuredHome) {
    return resolve(configuredHome);
  }

  const home = homedir();
  if (platform() === "win32") {
    return join(process.env.APPDATA?.trim() || join(home, "AppData", "Roaming"), "deepseek-remote");
  }
  if (platform() === "darwin") {
    return join(home, "Library", "Application Support", "deepseek-remote");
  }
  return join(
    process.env.XDG_DATA_HOME?.trim() || join(home, ".local", "share"),
    "deepseek-remote",
  );
}

function extractPayload(directory) {
  const archive = gunzipSync(Buffer.from(sea.getRawAsset(PAYLOAD_ASSET_KEY)));
  const files = decodePayload(archive);

  mkdirSync(directory, { recursive: true });
  for (const file of files) {
    const targetPath = join(directory, ...file.name.split("/"));
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, file.data, { mode: file.mode });
    if ((file.mode & 0o111) !== 0) {
      // 需要可执行的辅助二进制（frpc、node-pty spawn-helper）
      chmodSync(targetPath, file.mode);
    }
  }
  writeFileSync(join(directory, ".ready"), `${BUILD_TAG}\n`);
}

function installFrpc(directory) {
  const source = join(directory, "bin", platform() === "win32" ? "frpc.exe" : "frpc");
  if (!existsSync(source)) {
    return;
  }

  const targetDirectory = join(dataRoot(), "bin");
  const target = join(targetDirectory, platform() === "win32" ? "frpc.exe" : "frpc");
  if (existsSync(target)) {
    return;
  }

  mkdirSync(targetDirectory, { recursive: true });
  writeFileSync(target, readFileSync(source), { mode: 0o755 });
  chmodSync(target, 0o755);
}

if (seaRuntimeDirectory) {
  process.env.DEEPSEEK_REMOTE_SEA = "1";
  process.env.DEEPSEEK_REMOTE_RUNTIME_DIR = seaRuntimeDirectory;
  patchModuleResolution(seaRuntimeDirectory);
}

/**
 * 单文件运行时里 require() 只认内置模块，外部原生包必须从解压目录解析。
 * 保留原解析器优先，仅在失败时回退，避免影响正常模块图。
 */
function patchModuleResolution(runtimeDirectory) {
  const runtimeNodeModules = join(runtimeDirectory, "node_modules");
  const originalResolve = Module._resolveFilename;
  const fallbackRequire = createRequire(join(runtimeDirectory, "noop.js"));

  Module._resolveFilename = function patchedResolveFilename(request, ...rest) {
    try {
      return originalResolve.call(this, request, ...rest);
    } catch (error) {
      if (typeof request !== "string" || request.startsWith(".") || request.startsWith("/")) {
        throw error;
      }
      try {
        return fallbackRequire.resolve(request);
      } catch {
        throw error;
      }
    }
  };

  Module.globalPaths.unshift(runtimeNodeModules);
}
