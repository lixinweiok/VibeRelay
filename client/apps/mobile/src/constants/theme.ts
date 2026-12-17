/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, Uniwind, Tamagui, Unistyles, etc.
 */

import { Platform } from "react-native";

export const Colors = {
  light: {
    text: "#1A1A1A",
    background: "#FFFFFF",
    backgroundElement: "#FFFFFF",
    backgroundSelected: "#E3E3E0",
    textSecondary: "#6E6E6A",
    textSecondaryStrong: "#4A4A47",
    powerTrack: "#D8D8D4",
    overlaySoft: "rgba(0, 0, 0, 0.05)",
    overlayBorder: "rgba(0, 0, 0, 0.09)",
    overlayStrong: "rgba(0, 0, 0, 0.13)",
    powerBlue: "#2F7FE0",
    powerViolet: "#6C5CE7",
    powerMagenta: "#C05BC8",
    agentGreen: "#4A9E42",
    agentViolet: "#7A63C4",
    agentCyan: "#2E96B8",
    agentTeal: "#2F9E94",
    primaryForeground: "#F5F5F5",
  },
  dark: {
    text: "#F2F2F2",
    background: "#191919",
    backgroundElement: "#2A2A2A",
    backgroundSelected: "#383838",
    textSecondary: "#9A9A9A",
    textSecondaryStrong: "#A6A6A6",
    powerTrack: "#454545",
    overlaySoft: "rgba(255, 255, 255, 0.055)",
    overlayBorder: "rgba(255, 255, 255, 0.08)",
    overlayStrong: "rgba(255, 255, 255, 0.14)",
    powerBlue: "#3E96FF",
    powerViolet: "#7868FF",
    powerMagenta: "#C06DFF",
    agentGreen: "#6BBF59",
    agentViolet: "#9B84D6",
    agentCyan: "#48B9D9",
    agentTeal: "#4FB4AE",
    primaryForeground: "#141414",
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  default: {
    sans: "System",
    sansBold: "System",
    sansMedium: "System",
    sansSemiBold: "System",
    serif: "serif",
    rounded: "System",
    mono: "monospace",
    monoMedium: "monospace",
  },
  android: {
    sans: "sans-serif",
    sansBold: "sans-serif",
    sansMedium: "sans-serif-medium",
    sansSemiBold: "sans-serif-medium",
    serif: "serif",
    rounded: "sans-serif",
    mono: "monospace",
    monoMedium: "monospace",
  },
  ios: {
    sans: "System",
    sansBold: "System",
    sansMedium: "System",
    sansSemiBold: "System",
    serif: "serif",
    rounded: "System",
    mono: "Menlo",
    monoMedium: "Menlo",
  },
  web: {
    sans: "var(--font-display)",
    sansBold: "var(--font-display-bold)",
    sansMedium: "var(--font-display-medium)",
    sansSemiBold: "var(--font-display-semibold)",
    serif: "var(--font-serif)",
    rounded: "var(--font-rounded)",
    mono: "var(--font-mono)",
    monoMedium: "var(--font-mono-medium)",
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
