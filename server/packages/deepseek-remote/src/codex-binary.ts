import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { homedir, platform as currentPlatform } from "node:os";
import { delimiter, extname, join } from "node:path";

const stdioAppServerArgs = ["app-server", "--listen", "stdio://"] as const;
const sharedWindowsServerUrl = "ws://127.0.0.1:8788";
const windowsShellExtensions = new Set([".bat", ".cmd"]);

/**
 * ChatGPT 桌面版自带一个完整 Codex CLI（含 app-server 子命令）。找不到 `codex`
 * 时退回这些位置，用户就不必为了 relay 再单独装一份 @openai/codex。
 */
const chatGptBundledCodexCandidates: readonly string[] = [
  "/Applications/ChatGPT.app/Contents/Resources/codex",
  "~/Applications/ChatGPT.app/Contents/Resources/codex",
];

type CodexSpawnPlatform = NodeJS.Platform;

export type CodexAppServerSpawn = {
  readonly args: string[];
  readonly command: string;
  readonly shell: boolean;
  readonly windowsHide: boolean;
};

export type CodexAppServerSpawnInput = {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: CodexSpawnPlatform;
};

export type CodexAppServerMode = "stdio" | "socket";

export type CodexAppServerModeResolution = {
  readonly fallbackToStdio: boolean;
  readonly mode: CodexAppServerMode;
};

export function resolveCodexAppServerMode(
  input: CodexAppServerSpawnInput = {},
): CodexAppServerModeResolution {
  const env = input.env ?? process.env;
  const platform = input.platform ?? currentPlatform();
  const configuredMode = env.DEEPSEEK_REMOTE_APP_SERVER_MODE?.trim().toLowerCase();
  if (!configuredMode) {
    return platform === "darwin"
      ? { fallbackToStdio: true, mode: "socket" }
      : { fallbackToStdio: false, mode: "stdio" };
  }
  if (configuredMode === "stdio") {
    return { fallbackToStdio: false, mode: "stdio" };
  }
  if (configuredMode === "socket") {
    return { fallbackToStdio: false, mode: "socket" };
  }
  throw new Error(
    `Unsupported DEEPSEEK_REMOTE_APP_SERVER_MODE ${JSON.stringify(configuredMode)}. Expected "stdio" or "socket".`,
  );
}

export function resolveCodexAppServerSpawn(
  input: CodexAppServerSpawnInput = {},
): CodexAppServerSpawn {
  const platform = input.platform ?? currentPlatform();
  const env = input.env ?? process.env;
  const command = resolveCodexBinary(env, platform);
  if (platform === "win32" && shouldUseWindowsShell(command)) {
    return windowsShellSpawn(command, [...stdioAppServerArgs]);
  }
  return {
    command,
    args: [...stdioAppServerArgs],
    shell: false,
    windowsHide: platform === "win32",
  };
}

export function resolveCodexSharedAppServerSpawn(
  input: CodexAppServerSpawnInput = {},
): CodexAppServerSpawn {
  const platform = input.platform ?? currentPlatform();
  const command = resolveCodexBinary(input.env ?? process.env, platform);
  if (platform === "win32" && shouldUseWindowsShell(command)) {
    return windowsShellSpawn(
      command,
      ["app-server", "--listen", resolveCodexSharedAppServerRemoteAddress(platform)],
    );
  }
  return {
    command,
    args: ["app-server", "--listen", resolveCodexSharedAppServerRemoteAddress(platform)],
    shell: false,
    windowsHide: platform === "win32",
  };
}

export function resolveCodexSharedAppServerRemoteAddress(
  platform: CodexSpawnPlatform = currentPlatform(),
) {
  return platform === "win32" ? sharedWindowsServerUrl : "unix://";
}

export function resolveCodexBinary(
  env: NodeJS.ProcessEnv = process.env,
  platform: CodexSpawnPlatform = currentPlatform(),
) {
  const configured = env.CODEX_BIN?.trim();
  if (configured) {
    return configured;
  }
  const onPath = findExecutableOnPath("codex", env, platform);
  if (onPath) {
    return onPath === "codex" ? "codex" : onPath;
  }
  // PATH 靠不住：从 Finder / launchd 启动时 PATH 常常只有
  // /usr/bin:/bin:/usr/sbin:/sbin，npm / Homebrew / nvm 装出来的 codex 全都不在里面。
  // 所以再按平台扫一遍常见安装目录，最后才退回 ChatGPT.app 自带的那份。
  const known = findExecutableInKnownDirectories(env, platform);
  if (known) {
    return known;
  }
  if (platform === "darwin") {
    return findBundledCodexBinary(env) ?? "codex";
  }
  return "codex";
}

/** Windows 上 `codex` 是 .cmd/.exe 之类，直接找无扩展名会漏掉。 */
function codexExecutableFileNames(platform: CodexSpawnPlatform): readonly string[] {
  return platform === "win32" ? ["codex.exe", "codex.cmd", "codex.bat", "codex"] : ["codex"];
}

function isExecutableFile(candidate: string, platform: CodexSpawnPlatform) {
  try {
    accessSync(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * PATH 查找。命中时返回实际路径（用于区分「就是 PATH 上的 codex」和具体位置）。
 * 同目录多个扩展名时优先 `.exe` → `.cmd` → `.bat`。
 */
function findExecutableOnPath(
  name: string,
  env: NodeJS.ProcessEnv,
  platform: CodexSpawnPlatform,
): string | undefined {
  const pathValue = env.PATH ?? env.Path ?? "";
  const names = platform === "win32" ? codexExecutableFileNames(platform) : [name];
  for (const directory of pathValue.split(platform === "win32" ? ";" : delimiter)) {
    if (!directory) {
      continue;
    }
    for (const fileName of names) {
      const candidate = join(directory, fileName);
      if (isExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/** npm / pnpm / Homebrew / nvm 等常见全局安装目录，按平台列出。 */
function knownCodexDirectories(
  env: NodeJS.ProcessEnv,
  platform: CodexSpawnPlatform,
): readonly string[] {
  const home =
    env.HOME?.trim() ||
    (platform === "win32" ? env.USERPROFILE?.trim() : undefined) ||
    undefined;
  const dirs: string[] = [];

  if (platform === "win32") {
    const appData = env.APPDATA?.trim();
    const localAppData = env.LOCALAPPDATA?.trim();
    if (appData) {
      dirs.push(join(appData, "npm"));
    }
    if (localAppData) {
      dirs.push(join(localAppData, "pnpm"));
    }
  } else if (platform === "darwin") {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  } else {
    dirs.push("/usr/local/bin", "/usr/bin");
  }

  if (home) {
    dirs.push(
      join(home, ".npm-global", "bin"),
      join(home, ".local", "bin"),
      join(home, ".bun", "bin"),
      join(home, ".volta", "bin"),
    );
    if (platform === "darwin") {
      dirs.push(join(home, "Library", "pnpm"));
    }
    // nvm / fnm / asdf：npm -g 装的 codex 落在当前 node 版本目录里。
    dirs.push(
      ...nodeVersionBinDirectories(join(home, ".nvm", "versions", "node")),
      ...nodeVersionBinDirectories(join(home, ".fnm", "node-versions"), "installation"),
      ...nodeVersionBinDirectories(join(home, ".asdf", "installs", "nodejs")),
    );
  }
  return dirs;
}

/** nvm / fnm / asdf 的版本目录布局各不相同，只差中间那一段。 */
function nodeVersionBinDirectories(root: string, middleSegment = ""): string[] {
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }
  // 版本目录倒序，优先用较新的一份。
  entries.sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
  return entries.map((entry) => join(root, entry, middleSegment, "bin"));
}

function findExecutableInKnownDirectories(
  env: NodeJS.ProcessEnv,
  platform: CodexSpawnPlatform,
): string | undefined {
  const names = codexExecutableFileNames(platform);
  for (const directory of knownCodexDirectories(env, platform)) {
    for (const fileName of names) {
      const candidate = join(directory, fileName);
      if (isExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return undefined;
}

function findBundledCodexBinary(env: NodeJS.ProcessEnv) {
  const home = env.HOME?.trim() || homedir();
  for (const template of chatGptBundledCodexCandidates) {
    const candidate = template.startsWith("~") ? join(home, template.slice(2)) : template;
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function windowsShellSpawn(
  command: string,
  args: readonly string[],
): CodexAppServerSpawn {
  // Windows 上 shell:true 时不能同时传 args（Node 触发 DEP0190 告警），
  // 将静态参数拼进命令串由 cmd.exe 解析，行为等价且无告警。
  return {
    command: [quoteExecutable(command), ...args].join(" "),
    args: [],
    shell: true,
    windowsHide: true,
  };
}

function quoteExecutable(command: string) {
  return command.includes(" ") && !command.startsWith('"') ? `"${command}"` : command;
}

function shouldUseWindowsShell(command: string) {
  const extension = extname(command).toLowerCase();
  return extension === "" || windowsShellExtensions.has(extension);
}