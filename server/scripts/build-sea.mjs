#!/usr/bin/env node
/**
 * 把 deepseek-remote relay 打成 **单个可执行文件**（Node SEA）。
 *
 * 产物：
 *   build/sea/viberelay            (macOS/Linux，已 ad-hoc 签名)
 *   build/sea/viberelay.exe        (Windows)
 *
 * 原理：
 *   1. esbuild 把 packages/deepseek-remote/sea/entry.mjs 连同全部 JS 依赖
 *      打成单文件 ESM bundle（动态 import 内联、保留懒加载）
 *   2. 原生 .node / 协作模式模板 / frpc / package.json 打成一个自定义
 *      payload 归档（gzip 压缩），通过 SEA assets 内嵌进可执行文件
 *   3. 运行时由 sea/bootstrap.mjs 自解压到用户数据目录，并给 require()
 *      打补丁从解压目录解析原生包
 *
 * 用法：
 *   node scripts/build-sea.mjs [--node <原生 node 路径>] [--tag <标签>]
 *                              [--out <输出目录>] [--skip-frpc]
 *
 * 注意：--build-sea 需要 Node.js >= 25.5.0 且该 Node 构建开启了 SEA
 *      （官方发行版默认开启；Homebrew 等部分发行版编译时关闭）。
 *      本机若用的是这类 Node，用 --node 指向官方 node 即可。
 */

import { build as esbuildBuild } from "esbuild";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { encodePayload } from "../packages/deepseek-remote/sea/payload.mjs";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const serverRoot = resolve(scriptDirectory, "..");
const relayPackageDirectory = join(serverRoot, "packages", "deepseek-remote");
const seaDirectory = join(relayPackageDirectory, "sea");

const options = parseArgs(process.argv.slice(2));
const relayPackageJson = JSON.parse(
  readFileSync(join(relayPackageDirectory, "package.json"), "utf8"),
);
const buildVersion = relayPackageJson.version;

async function main() {
  const nodeBinary = resolveNodeBinary();
  assertSeaCapable(nodeBinary);

  const bundlePath = join(options.outDir, "sea", "relay.bundle.mjs");
  const payloadPath = join(options.outDir, "sea", "relay-payload.bin.gz");
  const executableBaseName = process.platform === "win32" ? "viberelay.exe" : "viberelay";
  const executablePath = join(options.outDir, "sea", executableBaseName);

  mkdirSync(dirname(bundlePath), { recursive: true });

  const nativePackages = collectNativePlatformPackages();
  console.log(`› 平台原生包（保持 external）: ${nativePackages.join(", ") || "(无)"}`);

  await bundleEntry(bundlePath, nativePackages);

  const payloadFiles = collectPayloadFiles(nativePackages);

  const tag = resolveBuildTag(bundlePath, payloadFiles);
  rewriteBuildTag(bundlePath, tag);

  const archive = encodePayload(payloadFiles);
  const compressed = gzipSync(archive, { level: 9 });
  writeFileSync(payloadPath, compressed);

  console.log(
    `› payload: ${payloadFiles.length} 个文件，` +
      `${formatBytes(archive.length)} → gzip ${formatBytes(compressed.length)}`,
  );
  console.log(`› build tag: ${tag}`);

  const seaConfigPath = join(options.outDir, "sea", "sea-config.json");
  writeFileSync(
    seaConfigPath,
    `${JSON.stringify(
      {
        main: bundlePath,
        mainFormat: "module",
        output: executablePath,
        disableExperimentalSEAWarning: true,
        useCodeCache: false,
        useSnapshot: false,
        assets: { "relay-payload.bin.gz": payloadPath },
      },
      null,
      2,
    )}\n`,
  );

  console.log(`› 生成单文件可执行: ${nodeBinary} --build-sea sea-config.json`);
  execFileSync(nodeBinary, ["--build-sea", seaConfigPath], { stdio: "inherit" });

  if (process.platform === "darwin") {
    console.log("› ad-hoc 签名（macOS 修改过 Mach-O 必须重新签名）");
    execFileSync("codesign", ["--force", "--sign", "-", executablePath], { stdio: "inherit" });
  }

  const size = statSync(executablePath).size;
  console.log(`\n✔ 完成: ${relative(serverRoot, executablePath)} (${formatBytes(size)})`);
}

// ---------------------------------------------------------------- 参数

function parseArgs(argv) {
  const parsed = {
    nodeBinary: undefined,
    tag: undefined,
    outDir: join(serverRoot, "build"),
    skipFrpc: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case "--node":
        parsed.nodeBinary = resolve(argv[++index]);
        break;
      case "--tag":
        parsed.tag = argv[++index];
        break;
      case "--out":
        parsed.outDir = resolve(argv[++index]);
        break;
      case "--skip-frpc":
        parsed.skipFrpc = true;
        break;
      case "--help":
        console.log(
          "用法: node scripts/build-sea.mjs [--node <node>] [--tag <tag>] [--out <dir>] [--skip-frpc]",
        );
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数: ${arg}`);
    }
  }

  return parsed;
}

// ---------------------------------------------------------------- Node 运行时

function resolveNodeBinary() {
  return options.nodeBinary ?? process.execPath;
}

function assertSeaCapable(nodeBinary) {
  const version = execFileSync(nodeBinary, ["-p", "process.versions.node"], {
    encoding: "utf8",
  }).trim();
  const [major, minor] = version.split(".").map(Number);
  if (major < 25 || (major === 25 && minor < 5)) {
    throw new Error(
      `--build-sea 需要 Node >= 25.5.0，当前为 ${version}。用 --node 指定官方 Node。`,
    );
  }

  const seaEnabled = execFileSync(
    nodeBinary,
    ["-p", "String(process.config.variables.single_executable_application)"],
    { encoding: "utf8" },
  ).trim();
  if (seaEnabled !== "true") {
    throw new Error(
      `${nodeBinary} 构建时关闭了 SEA（single_executable_application=${seaEnabled}）。` +
        "请用 --node 指向官方发行版 Node。",
    );
  }
}

// ---------------------------------------------------------------- 原生包收集

const nativePackagePatterns = [
  { owner: "libsql", prefix: "@libsql/" },
  { owner: "es-git", prefix: "es-git-" },
  { owner: "@lydell/node-pty", prefix: "@lydell/node-pty-" },
];

/**
 * 只把「当前平台的原生二进制包」标记为 external：
 * 其它 JS 依赖全部打进 bundle，保持可执行文件自包含。
 */
function collectNativePlatformPackages() {
  const nodeModules = join(serverRoot, "node_modules");
  const found = [];

  for (const { owner, prefix } of nativePackagePatterns) {
    const ownerManifestPath = join(nodeModules, owner, "package.json");
    if (!existsSync(ownerManifestPath)) {
      continue;
    }
    const optionalDependencies =
      JSON.parse(readFileSync(ownerManifestPath, "utf8")).optionalDependencies ?? {};
    for (const name of Object.keys(optionalDependencies)) {
      if (!name.startsWith(prefix)) {
        continue;
      }
      if (existsSync(join(nodeModules, ...name.split("/")))) {
        found.push(name);
      }
    }
  }

  return found;
}

// ---------------------------------------------------------------- 打包

async function bundleEntry(bundlePath, nativePackages) {
  await esbuildBuild({
    entryPoints: [join(seaDirectory, "entry.mjs")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    outfile: bundlePath,
    external: nativePackages,
    logLevel: "warning",
    sourcemap: false,
    legalComments: "none",
    define: { __RELAY_BUILD_TAG__: JSON.stringify("__pending__") },
    banner: {
      js: [
        'import { createRequire as __relayCreateRequire } from "node:module";',
        "const require = globalThis.require ?? __relayCreateRequire(import.meta.url);",
      ].join("\n"),
    },
  });
}

/**
 * 构建标签参与解压目录命名，内容变了就换目录，避免复用旧的自解压产物。
 */
function resolveBuildTag(bundlePath, payloadFiles) {
  const hash = createHash("sha256");
  hash.update(readFileSync(bundlePath));
  for (const file of payloadFiles) {
    hash.update(file.name);
    hash.update(file.data);
  }

  const explicit = options.tag ?? `${buildVersion}-${process.platform}-${process.arch}`;
  return `${explicit}-${hash.digest("hex").slice(0, 12)}`;
}

function rewriteBuildTag(bundlePath, tag) {
  const source = readFileSync(bundlePath, "utf8");
  const replaced = source.replaceAll(JSON.stringify("__pending__"), JSON.stringify(tag));
  writeFileSync(bundlePath, replaced);
}

// ---------------------------------------------------------------- payload

/**
 * payload 内容 = 运行时需要落盘的东西：
 *   - package.json            版本号（app.ts 读取）
 *   - collaboration-mode-templates/*.md
 *   - bin/frpc[.exe]          隧道客户端
 *   - node_modules/<原生包>/** 外部原生依赖
 */
function collectPayloadFiles(nativePackages) {
  const files = [];

  files.push({
    name: "package.json",
    data: Buffer.from(readFileSync(join(relayPackageDirectory, "package.json"))),
  });

  const templatesDirectory = join(relayPackageDirectory, "src", "collaboration-mode-templates");
  for (const name of readdirSync(templatesDirectory).sort()) {
    if (!name.endsWith(".md")) {
      continue;
    }
    files.push({
      name: `collaboration-mode-templates/${name}`,
      data: Buffer.from(readFileSync(join(templatesDirectory, name))),
    });
  }

  const frpcName = process.platform === "win32" ? "frpc.exe" : "frpc";
  const frpcPath = join(relayPackageDirectory, "bin", frpcName);
  if (existsSync(frpcPath) && !options.skipFrpc) {
    files.push({ name: `bin/${frpcName}`, data: Buffer.from(readFileSync(frpcPath)), mode: 0o755 });
  } else if (!options.skipFrpc) {
    console.warn(`⚠ 未找到 ${relative(serverRoot, frpcPath)}，发布包将不含内网穿透客户端 frpc。`);
  }

  const nodeModules = join(serverRoot, "node_modules");
  for (const packageName of nativePackages) {
    const packageDirectory = join(nodeModules, ...packageName.split("/"));
    for (const absolutePath of walkFiles(packageDirectory)) {
      files.push({
        name: `node_modules/${packageName}/${relative(packageDirectory, absolutePath).split("\\").join("/")}`,
        data: Buffer.from(readFileSync(absolutePath)),
        // 保留源文件权限：node-pty 的 spawn-helper 必须可执行，否则终端无法启动
        mode: statSync(absolutePath).mode & 0o777,
      });
    }
  }

  return files;
}

function walkFiles(directory, visited = new Set()) {
  const results = [];
  for (const entry of readdirSync(directory)) {
    const absolutePath = join(directory, entry);
    // 跟随符号链接：pnpm 用 isolated linker 时包目录是链接
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) {
      const realPath = realpathSync(absolutePath);
      if (visited.has(realPath)) {
        continue;
      }
      visited.add(realPath);
      results.push(...walkFiles(absolutePath, visited));
    } else if (stats.isFile()) {
      results.push(absolutePath);
    }
  }
  return results;
}

// ---------------------------------------------------------------- 工具

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

// 放在文件末尾调用，确保所有 const 声明（TDZ）都已求值。
await main().catch((error) => {
  console.error(`\n✖ 打包失败: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
