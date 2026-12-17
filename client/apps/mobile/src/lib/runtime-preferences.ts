import type { RuntimePreferences } from "deepseek-remote/api-schema";

export function runtimePreferencesForWorkspace(
  pending: RuntimePreferences | undefined,
  fallback: RuntimePreferences,
): RuntimePreferences {
  return pending ?? fallback;
}
