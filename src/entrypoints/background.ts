import type {
  BackgroundRequest,
  BackgroundRequestType,
  BackgroundResponses,
  FetchStylesheetResponse,
  RequestOf,
  TestEngineResponse,
} from "../browser/messages.ts";
import { errorMessage } from "../browser/messages.ts";
import { loadPreferences } from "../browser/preferences.ts";
import { activeTab, commandTab } from "../browser/tab-translator.ts";
import { clearCache, translateCached } from "../translation/engines/cache.ts";
import { providerFor, translateTexts } from "../translation/engines/index.ts";
import { loadEngineSettings } from "../translation/engines/settings.ts";

const TEST_SAMPLE = "Functional Core, Imperative Shell";
const MAX_TEXTS = 64;
const MAX_TEXT_LENGTH = 20_000;

// Dark Reader needs to read cross-origin stylesheets to rewrite their colors.
// Content-script fetch is subject to CORS; the background fetch is not.
async function fetchStylesheet(url: string): Promise<FetchStylesheetResponse> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) stylesheets can be fetched");
  const response = await fetch(url, { credentials: "omit" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return {
    ok: true,
    text: await response.text(),
    contentType: response.headers.get("content-type") || "text/css",
  };
}

async function testEngine(): Promise<TestEngineResponse> {
  const [settings, { target }] = await Promise.all([loadEngineSettings(), loadPreferences("target")]);
  const started = performance.now();
  const { translations } = await translateTexts([TEST_SAMPLE], target, settings, { fallback: false });
  return {
    ok: true,
    translation: translations[0] ?? "",
    engine: providerFor(settings.engine).label,
    elapsedMs: Math.round(performance.now() - started),
  };
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length <= MAX_TEXTS
    && value.every(text => typeof text === "string" && text.length <= MAX_TEXT_LENGTH);
}

type Handlers = {
  [K in BackgroundRequestType]: (message: RequestOf<K>) => Promise<BackgroundResponses[K]>;
};

const handlers: Handlers = {
  async translate({ texts }) {
    if (!isTextList(texts)) throw new Error("Invalid translation request");
    return { ok: true, translations: await translateCached(texts) };
  },
  "test-engine": testEngine,
  "clear-cache": async () => ({ ok: true, cleared: await clearCache() }),
  "toggle-translation": async () => commandTab(await activeTab(), "toggle"),
  "translation-state": async () => commandTab(await activeTab(), "state"),
  "fetch-stylesheet": ({ url }) => fetchStylesheet(String(url)),
};

function isRequest(message: unknown): message is BackgroundRequest {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof type === "string" && Object.hasOwn(handlers, type);
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-translate") void commandTab(tab, "toggle");
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isRequest(message)) return;
  const handle = handlers[message.type] as (request: BackgroundRequest) => Promise<unknown>;
  handle(message).then(sendResponse, (error: unknown) => sendResponse({ ok: false, error: errorMessage(error) }));
  return true; // Keep the channel open for the asynchronous response.
});
