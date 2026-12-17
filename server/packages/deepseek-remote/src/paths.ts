import { homedir, platform } from "node:os";
import { join, resolve } from "node:path";

const appDataDirectoryName = "deepseek-remote";

export function deepseekRemoteHome() {
  const configuredHome = process.env.DEEPSEEK_REMOTE_HOME?.trim();
  if (configuredHome) {
    return resolve(configuredHome);
  }

  return defaultDeepSeekRemoteHome();
}

export function deepseekRemoteDataPath(fileName: string) {
  return resolve(deepseekRemoteHome(), fileName);
}

export function legacyDeepSeekRemoteDataPath(fileName: string) {
  return resolve(process.cwd(), ".deepseek-remote", fileName);
}

/**
 * 单文件可执行（Node SEA）运行时的自解压目录。
 * 普通源码/dev 运行返回 undefined，此时资源仍按 import.meta.url 相对定位。
 */
export function relayRuntimeDirectory() {
  const configured = process.env.DEEPSEEK_REMOTE_RUNTIME_DIR?.trim();
  return configured ? resolve(configured) : undefined;
}

function defaultDeepSeekRemoteHome() {
  const home = homedir();
  switch (platform()) {
    case "darwin":
      return join(home, "Library", "Application Support", appDataDirectoryName);
    case "win32":
      return join(
        process.env.APPDATA?.trim() || join(home, "AppData", "Roaming"),
        appDataDirectoryName,
      );
    default:
      return join(
        process.env.XDG_DATA_HOME?.trim() || join(home, ".local", "share"),
        appDataDirectoryName,
      );
  }
}
