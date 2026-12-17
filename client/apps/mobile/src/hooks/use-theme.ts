/**
 * Returns the active color palette. Switches between the dark and light
 * palettes based on the persisted theme mode.
 */

import { useSelector } from "@legendapp/state/react";

import { Colors, type ThemeColor } from "@/constants/theme";
import { themeMode$ } from "@/state/theme-store";

export function useTheme(): Record<ThemeColor, string> {
  const mode = useSelector(() => themeMode$.mode.get());
  return Colors[mode];
}
