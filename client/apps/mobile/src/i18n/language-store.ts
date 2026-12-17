import { observable } from "@legendapp/state";

import { persistLocalObservable } from "@/state/persistence";

export type AppLanguage = "zh-Hans" | "en";

export const languageSettings$ = observable<{ language: AppLanguage }>({
  language: "zh-Hans",
});

persistLocalObservable(languageSettings$, "language-settings");

export function currentLanguage(): AppLanguage {
  return languageSettings$.language.peek();
}

export function setAppLanguage(language: AppLanguage) {
  languageSettings$.language.set(language);
}
