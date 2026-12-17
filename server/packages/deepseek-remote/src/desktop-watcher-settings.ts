import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { z } from "zod";

import { relayDebugLog } from "./debug-log.js";
import { deepseekRemoteDataPath } from "./paths.js";

export const DesktopWatcherSettingsSchema = z.object({
  enabled: z.boolean(),
});

export type DesktopWatcherSettings = z.infer<typeof DesktopWatcherSettingsSchema>;

const settingsFileName = "desktop-watcher.json";
const defaultSettings: DesktopWatcherSettings = { enabled: true };

let settingsLoaded = false;
let settings: DesktopWatcherSettings = defaultSettings;

export function getDesktopWatcherSettings(): DesktopWatcherSettings {
  if (!settingsLoaded) {
    settingsLoaded = true;
    try {
      const parsed = DesktopWatcherSettingsSchema.safeParse(
        JSON.parse(readFileSync(deepseekRemoteDataPath(settingsFileName), "utf8")),
      );
      if (parsed.success) {
        settings = parsed.data;
      }
    } catch {
      // No persisted settings yet.
    }
  }
  return settings;
}

export async function saveDesktopWatcherSettings(
  input: DesktopWatcherSettings,
): Promise<DesktopWatcherSettings> {
  getDesktopWatcherSettings();
  settings = DesktopWatcherSettingsSchema.parse(input);
  const path = deepseekRemoteDataPath(settingsFileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  relayDebugLog("desktop_watcher.settings_saved", { enabled: settings.enabled });
  return settings;
}
