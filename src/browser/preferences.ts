import {
  DEFAULT_ENGINE,
  DEFAULT_LLM_API,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_FALLBACK,
  DEFAULT_LLM_MODEL,
  ENGINES,
  LLM_APIS,
  type EngineId,
  type LlmApiStyle,
} from "../translation/engines/config.ts";

/**
 * Every user preference stored in `chrome.storage.sync`, with its default and
 * allowed values. All extension contexts read and write preferences through
 * this module, so a stored value is validated in one place and an unknown or
 * stale value always falls back to the default instead of leaking into the UI.
 */

export type Choice<T extends string> = readonly (readonly [T, string])[];

export const LANGUAGES = [
  ["zh-Hans", "Chinese (Simplified)"],
  ["zh-Hant", "Chinese (Traditional)"],
  ["en", "English"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["fr", "French"],
  ["de", "German"],
  ["es", "Spanish"],
  ["ru", "Russian"],
] as const satisfies Choice<string>;

/** How translation lines sit under the original text. */
export type TranslationStyle =
  | "default" | "quiet" | "claude" | "card" | "marker" | "wavy" | "ink" | "aurora" | "blur";
export const TRANSLATION_STYLES: Choice<TranslationStyle> = [
  ["default", "Rule"],
  ["quiet", "Quiet"],
  ["card", "Card"],
  ["claude", "Claude"],
  ["ink", "Ink"],
  ["marker", "Marker"],
  ["wavy", "Wavy"],
  ["aurora", "Aurora"],
  ["blur", "Reveal"],
];

/** Markdown viewer palette and typography. */
export type ViewerTheme = "default" | "claude" | "book" | "nord" | "swiss" | "terminal" | "aurora";
export const VIEWER_THEMES: Choice<ViewerTheme> = [
  ["default", "Plain"],
  ["claude", "Claude"],
  ["book", "Book"],
  ["nord", "Nord"],
  ["swiss", "Swiss"],
  ["terminal", "Terminal"],
  ["aurora", "Aurora"],
];

export type TranslationScope = "main" | "all";
export const TRANSLATION_SCOPES: Choice<TranslationScope> = [
  ["main", "Main content"],
  ["all", "Whole page"],
];

export interface Preferences {
  target: string;
  translationScope: TranslationScope;
  translationTheme: TranslationStyle;
  viewerTheme: ViewerTheme;
  darkMode: boolean;
  engine: EngineId;
  llmBaseUrl: string;
  llmModel: string;
  llmApi: LlmApiStyle;
  llmFallback: boolean;
}
export type PreferenceKey = keyof Preferences;

export const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze({
  target: "zh-Hans",
  translationScope: "main",
  translationTheme: "default",
  viewerTheme: "default",
  darkMode: true,
  engine: DEFAULT_ENGINE,
  llmBaseUrl: DEFAULT_LLM_BASE_URL,
  llmModel: DEFAULT_LLM_MODEL,
  llmApi: DEFAULT_LLM_API,
  llmFallback: DEFAULT_LLM_FALLBACK,
});

const PREFERENCE_KEYS = Object.keys(DEFAULT_PREFERENCES) as PreferenceKey[];

function oneOf<T extends string>(choices: Choice<T>) {
  return (value: unknown): T | undefined => choices.find(([code]) => code === value)?.[0];
}
const flag = (value: unknown) => (typeof value === "boolean" ? value : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

const PARSERS: { [K in PreferenceKey]: (value: unknown) => Preferences[K] | undefined } = {
  target: oneOf(LANGUAGES),
  translationScope: oneOf(TRANSLATION_SCOPES),
  translationTheme: oneOf(TRANSLATION_STYLES),
  viewerTheme: oneOf(VIEWER_THEMES),
  darkMode: flag,
  engine: oneOf(ENGINES),
  llmBaseUrl: text,
  llmModel: text,
  llmApi: oneOf(LLM_APIS),
  llmFallback: flag,
};

/** Validate one stored value, falling back to the default when it is missing or invalid. */
export function parsePreference<K extends PreferenceKey>(key: K, value: unknown): Preferences[K] {
  return PARSERS[key](value) ?? DEFAULT_PREFERENCES[key];
}

export function isPreferenceKey(key: string): key is PreferenceKey {
  return Object.hasOwn(DEFAULT_PREFERENCES, key);
}

/** Read preferences from sync storage. Without keys, every preference is returned. */
export async function loadPreferences(): Promise<Preferences>;
export async function loadPreferences<K extends PreferenceKey>(...keys: K[]): Promise<Pick<Preferences, K>>;
export async function loadPreferences(...keys: PreferenceKey[]): Promise<Partial<Preferences>> {
  const wanted = keys.length ? keys : PREFERENCE_KEYS;
  const stored = await chrome.storage.sync.get(wanted);
  return Object.fromEntries(wanted.map(key => [key, parsePreference(key, stored[key])]));
}

export function savePreferences(values: Partial<Preferences>): Promise<void> {
  return chrome.storage.sync.set(values);
}

export type PreferenceChanges = Partial<Preferences>;

/** Subscribe to validated preference changes. Returns an unsubscribe function. */
export function onPreferencesChanged(listener: (changes: PreferenceChanges) => void): () => void {
  const handle = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "sync") return;
    const parsed: Record<string, unknown> = {};
    for (const [key, change] of Object.entries(changes)) {
      if (isPreferenceKey(key)) parsed[key] = parsePreference(key, change.newValue);
    }
    if (Object.keys(parsed).length) listener(parsed as PreferenceChanges);
  };
  chrome.storage.onChanged.addListener(handle);
  return () => chrome.storage.onChanged.removeListener(handle);
}

export function languageName(code: string): string {
  return LANGUAGES.find(([value]) => value === code)?.[1] ?? code;
}
