/**
 * Message contracts between extension contexts.
 *
 * Every request to the background has exactly one response shape, recorded in
 * `BackgroundResponses`, and every response is a `Result`: callers branch on
 * `ok` instead of guessing whether a failure arrived as a rejection, an
 * `undefined`, or an error string.
 */

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Requests handled by the background script. */
export type BackgroundRequest =
  | { type: "translate"; texts: string[] }
  /** Translate a sample with the saved engine, bypassing the cache and the fallback. */
  | { type: "test-engine" }
  | { type: "clear-cache" }
  /** Toggle translation in the active tab. */
  | { type: "toggle-translation" }
  /** Report whether the active tab is being translated. */
  | { type: "translation-state" }
  | { type: "fetch-stylesheet"; url: string };

export type TranslateResponse = Result<{ translations: string[] }>;
export type TestEngineResponse = Result<{ translation: string; engine: string; elapsedMs: number }>;
export type ClearCacheResponse = Result<{ cleared: number }>;
export type TranslationState = Result<{ active: boolean }>;
export type FetchStylesheetResponse = Result<{ text: string; contentType: string }>;

export interface BackgroundResponses {
  translate: TranslateResponse;
  "test-engine": TestEngineResponse;
  "clear-cache": ClearCacheResponse;
  "toggle-translation": TranslationState;
  "translation-state": TranslationState;
  "fetch-stylesheet": FetchStylesheetResponse;
}

export type BackgroundRequestType = BackgroundRequest["type"];
export type RequestOf<K extends BackgroundRequestType> = Extract<BackgroundRequest, { type: K }>;

/**
 * Background → page translator. Content scripts receive it through
 * `tabs.sendMessage`. The Markdown viewer is an extension page, which
 * `tabs.sendMessage` does not reach in every browser, so the background
 * broadcasts it with `runtime.sendMessage` and `tabId` names the recipient.
 */
export interface TranslatorCommand {
  type: "translator";
  action: "toggle" | "state";
  tabId: number;
}
export interface TranslatorReply {
  active: boolean;
}

export async function sendToBackground<K extends BackgroundRequestType>(
  message: RequestOf<K>,
): Promise<BackgroundResponses[K]> {
  try {
    const response = (await chrome.runtime.sendMessage(message)) as BackgroundResponses[K] | undefined;
    return response ?? ({ ok: false, error: "No response from the background script" } as BackgroundResponses[K]);
  } catch (error) {
    return { ok: false, error: errorMessage(error) } as BackgroundResponses[K];
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message);
  return String(error);
}
