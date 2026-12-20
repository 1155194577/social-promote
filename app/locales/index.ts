import en from "./en.json" with { type: "json" };
import zhHK from "./zh-HK.json" with { type: "json" };
import zhCN from "./zh-CN.json" with { type: "json" };

export const languageNames = { en: "English", "zh-HK": "繁體中文", "zh-CN": "简体中文" } as const;
export type Locale = keyof typeof languageNames;
type Message = keyof typeof en;
type Values = Record<string, string | number>;
const catalogs: Record<Locale, Record<Message, string>> = { en, "zh-HK": zhHK, "zh-CN": zhCN };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && Object.hasOwn(languageNames, value);
}

export function resolveLocale(saved: string | null, preferred: readonly string[]): Locale {
  if (isLocale(saved)) return saved;
  for (const tag of preferred) {
    const [language, ...parts] = tag.toLowerCase().split("-");
    if (language === "en") return "en";
    if (language === "zh") {
      if (parts.includes("hant")) return "zh-HK";
      if (parts.includes("hans")) return "zh-CN";
      return parts.some((part) => part === "hk" || part === "tw" || part === "mo") ? "zh-HK" : "zh-CN";
    }
  }
  return "en";
}

export function translator(locale: Locale) {
  return (key: Message, values: Values = {}): string =>
    catalogs[locale][key].replace(/\{(\w+)\}/g, (token, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : token);
}
