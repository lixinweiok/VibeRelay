import { observable } from "@legendapp/state";
import { Uniwind } from "uniwind";

import { persistLocalObservable } from "./persistence";

export type ThemeMode = "dark" | "light";

export const themeMode$ = observable<{ mode: ThemeMode }>({ mode: "dark" });

persistLocalObservable(themeMode$, "theme-mode");

export function getThemeMode(): ThemeMode {
  return themeMode$.mode.peek();
}

export function setThemeMode(mode: ThemeMode) {
  themeMode$.mode.set(mode);
  applyUniwindTheme(mode);
}

export function toggleThemeMode() {
  setThemeMode(getThemeMode() === "dark" ? "light" : "dark");
}

export function applyUniwindTheme(mode: ThemeMode) {
  try {
    Uniwind.setTheme(mode);
  } catch {
    // Older uniwind runtimes may reject explicit themes; keep the current one.
  }
}
