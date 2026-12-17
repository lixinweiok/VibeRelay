import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import {
  focusCodexComposer,
  openCodexThread,
  readCodexComposerText,
  readSelectedCodexThreadId,
  stopCodexTurn,
} from "./codex-cdp.js";
import { relayDebugLog } from "./debug-log.js";
import { deepseekRemoteDataPath } from "./paths.js";

const execFileAsync = promisify(execFile);

/**
 * Commands the mobile app can send to the desktop. The relay turns these into
 * keyboard actions on the computer running Codex, so the phone never needs to
 * hold the thread writer lock itself.
 */
export type DesktopCommand =
  | { action: "new_thread" }
  | { action: "open_thread"; threadId: string; title?: string }
  | { action: "type"; text: string }
  | { action: "paste_image"; path: string; mimeType?: string }
  | { action: "read_input" }
  | { action: "send" }
  | { action: "stop" }
  | { action: "focus_dsh" };

export type DesktopCommandResult = { ok: true; text?: string } | { ok: false; message: string };

const configuredDesktopAppName = process.env.DEEPSEEK_REMOTE_DESKTOP_APP?.trim();
const newThreadShortcut = process.env.DEEPSEEK_REMOTE_DESKTOP_NEW_SHORTCUT?.trim() || "n";
let detectedDesktopAppName: string | undefined;

const autoFocusSettingsFileName = "desktop-settings.json";
let autoFocusDesktopInitialized: Promise<void> | undefined;
let autoFocusDesktop = readAutoFocusDesktopFromEnvironment();

/**
 * Whether desktop commands may bring the Codex window to the front.
 * Controlled by DEEPSEEK_REMOTE_DESKTOP_FOCUS (0/false/off disables) or the
 * persisted relay setting exposed over the auto-focus API. Reading the input
 * field never focuses the window regardless of this setting.
 */
function readAutoFocusDesktopFromEnvironment() {
  const value = process.env.DEEPSEEK_REMOTE_DESKTOP_FOCUS?.trim().toLowerCase();
  if (value) {
    return value !== "0" && value !== "false" && value !== "off";
  }
  return true;
}

export function isAutoFocusDesktopEnabled() {
  return autoFocusDesktop;
}

export async function setAutoFocusDesktop(enabled: boolean) {
  autoFocusDesktop = enabled;
  const path = deepseekRemoteDataPath(autoFocusSettingsFileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ autoFocus: enabled }, null, 2)}\n`, {
    mode: 0o600,
  });
}

async function ensureAutoFocusDesktopLoaded() {
  if (autoFocusDesktopInitialized) {
    return autoFocusDesktopInitialized;
  }
  autoFocusDesktopInitialized = (async () => {
    try {
      const payload = JSON.parse(
        await readFile(deepseekRemoteDataPath(autoFocusSettingsFileName), "utf8"),
      ) as { autoFocus?: unknown };
      if (typeof payload.autoFocus === "boolean") {
        autoFocusDesktop = payload.autoFocus;
      }
    } catch {
      // No persisted setting yet; keep the environment default.
    }
  })();
  return autoFocusDesktopInitialized;
}

/**
 * Resolves the desktop Codex app to control. Priority: explicit
 * DEEPSEEK_REMOTE_DESKTOP_APP → a frontmost macOS app named *Codex* → "ChatGPT"
 * fallback (matches the upstream default).
 */
async function resolveDesktopAppName(): Promise<string> {
  if (configuredDesktopAppName) {
    return configuredDesktopAppName;
  }
  if (detectedDesktopAppName) {
    return detectedDesktopAppName;
  }
  if (process.platform === "darwin") {
    try {
      const { stdout } = await execFileAsync(
        "osascript",
        [
          "-e",
          `tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
  return frontApp
end tell`,
        ],
        { timeout: 5_000 },
      );
      const frontmost = stdout.trim();
      if (frontmost && /codex/i.test(frontmost)) {
        detectedDesktopAppName = frontmost;
        return frontmost;
      }
    } catch {
      // Accessibility permission may be missing; fall through to defaults.
    }
  }
  detectedDesktopAppName = "ChatGPT";
  return "ChatGPT";
}

function errorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function darwinErrorMessage(error: unknown) {
  const message = errorMessage(error);
  if (/(1002|not allowed|不允许发送按键|osascript 不允许)/i.test(message)) {
    return `macOS 辅助功能权限未开启：请在 系统设置 > 隐私与安全性 > 辅助功能 中允许运行 DeepSeek Remote 的程序控制电脑。原始错误：${message}`;
  }
  return message;
}

function appleScriptString(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

async function darwinSetClipboardImage(filePath: string, mimeType?: string) {
  const lowerMime = mimeType?.toLowerCase() ?? "";
  if (lowerMime === "image/jpeg" || /\.jpe?g$/i.test(filePath)) {
    await runOsascript(
      `set the clipboard to (read (POSIX file "${appleScriptString(filePath)}") as «class JPEG»)`,
    );
    return;
  }
  try {
    await runOsascript(
      `set the clipboard to (read (POSIX file "${appleScriptString(filePath)}") as «class PNGf»)`,
    );
  } catch (error) {
    // Not a PNG — convert through sips so any image format can be pasted.
    const directory = await mkdtemp(join(tmpdir(), "deepseek-remote-image-"));
    const convertedPath = join(directory, "clipboard.png");
    try {
      await execFileAsync("sips", ["-s", "format", "png", filePath, "--out", convertedPath], {
        timeout: 20_000,
      });
      await runOsascript(
        `set the clipboard to (read (POSIX file "${appleScriptString(convertedPath)}") as «class PNGf»)`,
      );
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
}

async function runOsascript(script: string) {
  await execFileAsync("osascript", ["-e", script], { timeout: 15_000 });
}

async function runOsascriptCapture(script: string) {
  const { stdout } = await execFileAsync("osascript", ["-e", script], { timeout: 15_000 });
  return stdout.trim();
}

/**
 * Brings the desktop Codex app to the front and un-minimizes any minimized
 * windows so auto-focus works even when the app was minimized (including on a
 * secondary display, where the `miniaturized` property is unreliable). Uses
 * the AXMinimized accessibility attribute instead of the `miniaturized`
 * property, which macOS reports as missing value / cannot be set for windows
 * on external displays.
 */
async function focusDesktopApp(desktopAppName: string) {
  await runOsascript(`tell application "${appleScriptString(desktopAppName)}" to activate`);
  await runOsascript(`tell application "System Events"
  tell process "${appleScriptString(desktopAppName)}"
    set frontmost to true
    repeat with w in windows
      try
        if value of attribute "AXMinimized" of w is true then
          set value of attribute "AXMinimized" of w to false
        end if
      end try
    end repeat
  end tell
end tell`);
}

async function darwinReadInput(): Promise<string> {
  const desktopAppName = await resolveDesktopAppName();
  const script = `tell application "System Events"
  tell process "${appleScriptString(desktopAppName)}"
    set theText to ""
    try
      repeat with w in windows
        try
          set theText to value of (first text area of w whose focused is true)
          if theText is not missing value then exit repeat
        on error
        end try
      end repeat
    end try
    if theText is missing value then set theText to ""
    return theText
  end tell
end tell`;
  return runOsascriptCapture(script);
}

function windowsReadInputScript(): string {
  return `$ErrorActionPreference = "Stop"
try {
  Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
  Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop
  $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($null -eq $focused) { ""; exit }
  $vp = $null
  if ($focused.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    [Console]::Write($vp.Current.Value)
    exit
  }
  $tp = $null
  if ($focused.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
    [Console]::Write($tp.DocumentRange.GetText(-1))
    exit
  }
  ""
} catch {
  ""
}`;
}

async function darwinCommand(command: DesktopCommand): Promise<DesktopCommandResult> {
  const desktopAppName = await resolveDesktopAppName();
  try {
    switch (command.action) {
      case "new_thread": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        await focusDesktopApp(desktopAppName);
        await runOsascript(
          `tell application "System Events" to keystroke "${appleScriptString(newThreadShortcut)}" using command down`,
        );
        return { ok: true };
      }
      case "open_thread": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        await focusDesktopApp(desktopAppName);
        const opened = await openCodexThread(command.threadId, { title: command.title });
        return opened ? { ok: true } : { ok: false, message: openThreadNotFoundMessage() };
      }
      case "send": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        await focusDesktopApp(desktopAppName);
        await runOsascript(`tell application "System Events" to key code 36`);
        return { ok: true };
      }
      case "stop": {
        // Clicking the desktop stop button over CDP does not need window
        // focus, so it deliberately bypasses the auto-focus gate.
        const stopped = await stopCodexTurn();
        return stopped
          ? { ok: true }
          : { ok: false, message: "未能在桌面 Codex 中找到停止按钮（可能当前没有正在运行的任务）。" };
      }
      case "type": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        const text = command.text ?? "";
        await focusCodexComposer();
        const directory = await mkdtemp(join(tmpdir(), "deepseek-remote-type-"));
        const filePath = join(directory, "input.txt");
        try {
          await focusDesktopApp(desktopAppName);
          await runOsascript(
            `tell application "System Events" to keystroke "a" using command down`,
          );
          await runOsascript(`tell application "System Events" to key code 51`);
          if (text) {
            await writeFile(filePath, text, "utf8");
            await runOsascript(
              `set the clipboard to (read (POSIX file "${appleScriptString(filePath)}") as «class utf8»)`,
            );
            await runOsascript(
              `tell application "System Events" to keystroke "v" using command down`,
            );
          }
        } finally {
          await rm(directory, { force: true, recursive: true });
        }
        return { ok: true };
      }
      case "paste_image": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        if (!command.path) {
          return { ok: false, message: "Missing image path." };
        }
        await darwinSetClipboardImage(command.path, command.mimeType);
        await focusDesktopApp(desktopAppName);
        await runOsascript(`tell application "System Events" to keystroke "v" using command down`);
        return { ok: true };
      }
      case "read_input": {
        const cdpText = await readCodexComposerText();
        if (cdpText !== undefined) {
          return { ok: true, text: cdpText };
        }
        const text = await darwinReadInput();
        return { ok: true, text };
      }
      case "focus_dsh": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        const focused = await focusDshBrowserWindow();
        return focused ? { ok: true } : { ok: false, message: "未找到 DeepSeek Harness 网页窗口。" };
      }
    }
  } catch (error) {
    return { ok: false, message: darwinErrorMessage(error) };
  }
}

/**
 * Brings the browser window showing the dsh web UI (127.0.0.1:3080) to the
 * front. Tries Chrome, Safari and Arc by tab URL, then falls back to
 * activating Chrome so the user lands on the dsh page.
 */
async function focusDshBrowserWindow(): Promise<boolean> {
  if (process.platform === "darwin") {
    const scripts = [
      `tell application "Google Chrome"
  set found to false
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t contains "127.0.0.1:3080" or URL of t contains "localhost:3080" then
        set index of w to 1
        set found to true
      end if
    end repeat
  end repeat
  if found then activate
  return found
end tell`,
      `tell application "Safari"
  set found to false
  repeat with w in windows
    repeat with d in documents of w
      if URL of d contains "127.0.0.1:3080" or URL of d contains "localhost:3080" then
        set index of w to 1
        set found to true
      end if
    end repeat
  end repeat
  if found then activate
  return found
end tell`,
      `tell application "Arc"
  set found to false
  repeat with w in windows
    repeat with t in tabs of w
      if URL of t contains "127.0.0.1:3080" or URL of t contains "localhost:3080" then
        set index of w to 1
        set found to true
      end if
    end repeat
  end repeat
  if found then activate
  return found
end tell`,
    ];
    for (const script of scripts) {
      try {
        const { stdout } = await execFileAsync("osascript", ["-e", script], {
          timeout: 10_000,
        });
        if (String(stdout).trim() === "true") {
          return true;
        }
      } catch {
        // Browser not installed or not running; try the next one.
      }
    }
    try {
      await focusDesktopApp("Google Chrome");
      return true;
    } catch {
      return false;
    }
  }
  // Windows / Linux: activate a Chrome or Edge process.
  try {
    await focusDesktopApp("Google Chrome");
    return true;
  } catch {
    return false;
  }
}

function windowsActivateAppScript(): string {
  const target = configuredDesktopAppName ?? "ChatGPT";
  const candidates = Array.from(
    new Set([target, "Codex", "ChatGPT"].filter((value) => Boolean(value))),
  );
  const pickSteps = candidates.map((name, index) => {
    const picker = `(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and ($_.ProcessName -like '*${name}*' -or $_.MainWindowTitle -like '*${name}*') } | Select-Object -First 1)`;
    return index === 0
      ? `$proc = ${picker};`
      : `if ($null -eq $proc) { $proc = ${picker} };`;
  });
  return `$dbgLog = Join-Path $env:APPDATA 'deepseek-remote\\focus-debug.log';
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();' -Name WinFocus -Namespace Native;
$wshell = New-Object -ComObject wscript.shell;
$fgBefore = [Native.WinFocus]::GetForegroundWindow();
${pickSteps.join(" ")}
if ($null -ne $proc) {
  $hwnd = $proc.MainWindowHandle;
  if ([Native.WinFocus]::IsIconic($hwnd)) { [void][Native.WinFocus]::ShowWindow($hwnd, 9) };
  $aa = $wshell.AppActivate($proc.Id);
  Start-Sleep -Milliseconds 120;
  if ([Native.WinFocus]::GetForegroundWindow() -ne $hwnd) { $wshell.SendKeys('%'); Start-Sleep -Milliseconds 80; [void][Native.WinFocus]::SetForegroundWindow($hwnd) };
  Start-Sleep -Milliseconds 150;
  $fgAfter = [Native.WinFocus]::GetForegroundWindow();
  "$(Get-Date -Format o) picked=$($proc.Id) name=$($proc.ProcessName) title='$($proc.MainWindowTitle)' hwnd=$hwnd appActivate=$aa fgBefore=$fgBefore fgAfter=$fgAfter" | Out-File -FilePath $dbgLog -Append -Encoding utf8;
} else {
  "$(Get-Date -Format o) NO_MATCH fgBefore=$fgBefore" | Out-File -FilePath $dbgLog -Append -Encoding utf8;
};`;
}

function windowsSendKeysScript(command: DesktopCommand, clipboardFile?: string): string {
  const activateApp = windowsActivateAppScript();
  switch (command.action) {
    case "new_thread": {
      return `${activateApp} $wshell.SendKeys("^${newThreadShortcut}")`;
    }
    case "open_thread": {
      return activateApp;
    }
    case "send": {
      return `${activateApp} $wshell.SendKeys("{ENTER}")`;
    }
    case "stop": {
      return "";
    }
    case "type": {
      if (!clipboardFile) {
        return activateApp;
      }
      const pasteStep = ` Set-Clipboard -Value (Get-Content -Raw -Encoding UTF8 -LiteralPath '${clipboardFile.replace(/'/g, "''")}'); Start-Sleep -Milliseconds 150; $wshell.SendKeys("^v")`;
      return `${activateApp} $wshell.SendKeys("^a"); $wshell.SendKeys("{BACKSPACE}"); Start-Sleep -Milliseconds 100;${pasteStep}`;
    }
    case "paste_image": {
      const escapedPath = command.path.replace(/'/g, "''");
      return `${activateApp} Set-Clipboard -Path '${escapedPath}' -ErrorAction Stop; Start-Sleep -Milliseconds 150; $wshell.SendKeys("^v")`;
    }
    case "read_input": {
      return windowsReadInputScript();
    }
    case "focus_dsh": {
      return activateApp;
    }
  }
}

async function windowsCommand(command: DesktopCommand): Promise<DesktopCommandResult> {
  try {
    if (command.action === "open_thread") {
      if (!isAutoFocusDesktopEnabled()) {
        return desktopFocusDisabledResult();
      }
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-STA", "-Command", windowsActivateAppScript()],
        {
          timeout: 15_000,
          windowsHide: true,
        },
      ).catch(() => undefined);
      const opened = await openCodexThread(command.threadId, { title: command.title });
      return opened ? { ok: true } : { ok: false, message: openThreadNotFoundMessage() };
    }
    if (command.action === "read_input") {
      const cdpText = await readCodexComposerText();
      if (cdpText !== undefined) {
        return { ok: true, text: cdpText };
      }
    }
    if (command.action === "stop") {
      const stopped = await stopCodexTurn();
      return stopped
        ? { ok: true }
        : { ok: false, message: "未能在桌面 Codex 中找到停止按钮（可能当前没有正在运行的任务）。" };
    }
    if (!isAutoFocusDesktopEnabled() && command.action !== "read_input") {
      return desktopFocusDisabledResult();
    }
    let clipboardFile: string | undefined;
    if (command.action === "type" && command.text) {
      const directory = await mkdtemp(join(tmpdir(), "deepseek-remote-type-"));
      clipboardFile = join(directory, "input.txt");
      await writeFile(clipboardFile, command.text, "utf8");
    }
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-STA", "-Command", windowsSendKeysScript(command, clipboardFile)],
        {
          timeout: 15_000,
          windowsHide: true,
        },
      );
      return command.action === "read_input" ? { ok: true, text: stdout.trim() } : { ok: true };
    } finally {
      if (clipboardFile) {
        await rm(dirname(clipboardFile), { force: true, recursive: true });
      }
    }
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

async function linuxCommand(command: DesktopCommand): Promise<DesktopCommandResult> {
  try {
    switch (command.action) {
      case "new_thread": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        await execFileAsync("xdotool", ["key", `ctrl+${newThreadShortcut}`], { timeout: 10_000 });
        return { ok: true };
      }
      case "open_thread": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        const opened = await openCodexThread(command.threadId, { title: command.title });
        return opened ? { ok: true } : { ok: false, message: openThreadNotFoundMessage() };
      }
      case "send": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        await execFileAsync("xdotool", ["key", "Return"], { timeout: 10_000 });
        return { ok: true };
      }
      case "stop": {
        const stopped = await stopCodexTurn();
        return stopped
          ? { ok: true }
          : { ok: false, message: "未能在桌面 Codex 中找到停止按钮（可能当前没有正在运行的任务）。" };
      }
      case "type": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        const text = command.text ?? "";
        await focusCodexComposer();
        await execFileAsync("xdotool", ["key", "ctrl+a"], { timeout: 10_000 });
        await execFileAsync("xdotool", ["key", "BackSpace"], { timeout: 10_000 });
        if (text) {
          const directory = await mkdtemp(join(tmpdir(), "deepseek-remote-type-"));
          const filePath = join(directory, "input.txt");
          try {
            await writeFile(filePath, text, "utf8");
            await execFileAsync("xclip", ["-selection", "clipboard", "-i", filePath], {
              timeout: 10_000,
            });
            await execFileAsync("xdotool", ["key", "ctrl+v"], { timeout: 10_000 });
          } finally {
            await rm(directory, { force: true, recursive: true });
          }
        }
        return { ok: true };
      }
      case "paste_image": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        if (!command.path) {
          return { ok: false, message: "Missing image path." };
        }
        const mimeType = command.mimeType?.toLowerCase() ?? "";
        const target = mimeType === "image/jpeg" ? "image/jpeg" : "image/png";
        await execFileAsync(
          "xclip",
          ["-selection", "clipboard", "-t", target, "-i", command.path],
          { timeout: 10_000 },
        );
        await execFileAsync("xdotool", ["key", "ctrl+v"], { timeout: 10_000 });
        return { ok: true };
      }
      case "read_input": {
        const cdpText = await readCodexComposerText();
        return { ok: true, text: cdpText ?? "" };
      }
      case "focus_dsh": {
        if (!isAutoFocusDesktopEnabled()) {
          return desktopFocusDisabledResult();
        }
        await execFileAsync("xdotool", ["search", "--onlyvisible", "--name", "Chrome"], {
          timeout: 10_000,
        });
        return { ok: true };
      }
    }
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

export function currentDesktopPlatform(): string {
  return process.platform;
}

let desktopCommandQueue: Promise<void> = Promise.resolve();

export async function executeDesktopCommand(
  command: DesktopCommand,
): Promise<DesktopCommandResult & { platform: string }> {
  const run = async (): Promise<DesktopCommandResult & { platform: string }> => {
    const platform = process.platform;
    await ensureAutoFocusDesktopLoaded();
    relayDebugLog("desktop.command", { action: command.action, platform });
    let result: DesktopCommandResult;
    if (platform === "darwin") {
      result = await darwinCommand(command);
    } else if (platform === "win32") {
      result = await windowsCommand(command);
    } else if (platform === "linux") {
      result = await linuxCommand(command);
    } else {
      result = { ok: false, message: `Unsupported platform ${platform}.` };
    }
    return { ...result, platform };
  };

  // 桌面指令必须串行执行：type 这类指令内部是「全选→删除→粘贴」的异步序列，
  // 若并发执行会互相穿插，导致输入框内容被粘贴多份。
  const pending = desktopCommandQueue.then(run, run);
  desktopCommandQueue = pending.then(
    () => undefined,
    () => undefined,
  );
  return pending;
}

function openThreadNotFoundMessage() {
  return "未能在桌面 Codex 中找到该会话：请确认桌面应用已运行（远程调试端口 9229）且该会话未被归档。";
}

export type DesktopThreadWatcherOptions = {
  intervalMs?: number;
  onThreadSelected: (threadId: string) => void;
};

/**
 * Watches the thread selected in the desktop Codex app and reports changes so
 * the relay can mirror the desktop selection to paired phones. Best-effort:
 * when CDP is unavailable or the follow setting is disabled it stays silent.
 */
export function startDesktopThreadWatcher(options: DesktopThreadWatcherOptions) {
  let stopped = false;
  let pollInflight = false;
  let primed = false;
  let lastSelectedThreadId: string | undefined;

  const poll = async () => {
    if (stopped || pollInflight) {
      return;
    }
    pollInflight = true;
    try {
      const threadId = await readSelectedCodexThreadId();
      if (stopped || threadId === undefined) {
        return;
      }
      if (!primed) {
        primed = true;
        lastSelectedThreadId = threadId;
        return;
      }
      if (threadId !== lastSelectedThreadId) {
        lastSelectedThreadId = threadId;
        relayDebugLog("desktop.thread_selected", { threadId });
        options.onThreadSelected(threadId);
      }
    } finally {
      pollInflight = false;
    }
  };

  void ensureAutoFocusDesktopLoaded().then(() => poll());
  const timer = setInterval(() => void poll(), options.intervalMs ?? 2_000);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

function desktopFocusDisabledResult(): DesktopCommandResult {
  return {
    ok: false,
    message: "自动聚焦已关闭：请在电脑上打开 Codex 窗口，或在设置中开启「自动聚焦桌面」后再操作。",
  };
}
