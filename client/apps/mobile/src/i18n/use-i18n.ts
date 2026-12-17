import { useSelector } from "@legendapp/state/react";

import {
  currentLanguage,
  languageSettings$,
  setAppLanguage,
  type AppLanguage,
} from "./language-store";
import { strings, type TranslationKey } from "./strings";

export type { AppLanguage } from "./language-store";

export function translate(key: TranslationKey, params?: Record<string, string | number>): string {
  const language = currentLanguage();
  let template = strings[language][key] ?? strings["zh-Hans"][key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.replaceAll(`{${name}}`, String(value));
    }
  }
  return template;
}

export function useI18n() {
  const language = useSelector(() => languageSettings$.language.get());
  return {
    language,
    t: (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(key, params),
  };
}

export { currentLanguage, setAppLanguage };
