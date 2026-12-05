import type { TranslationState, TranslatorCommand, TranslatorReply } from "./messages.ts";
import { errorMessage } from "./messages.ts";

/**
 * Background-side control of the page translator.
 *
 * Web pages do not carry the translator until it is first used: the always-on
 * content script only provides dark mode, and the translator bundle (with
 * KaTeX, two thirds of its size) is injected into a tab the first time the
 * user turns translation on. The Markdown viewer is an extension page that
 * bundles its own translator, so it is addressed by message instead.
 */

export const TRANSLATOR_SCRIPT = "translator.js";
export const TRANSLATOR_STYLES = ["translator.css", "vendor/katex/katex.min.css"];

/** What the injected translator exposes on its isolated world's global object. */
export interface TranslatorHandle {
  readonly active: boolean;
  toggle(): Promise<boolean>;
}
export type TranslatorGlobal = typeof globalThis & { lucidTranslator?: TranslatorHandle };

type Action = TranslatorCommand["action"];

function isExtensionPage(url: string | undefined): boolean {
  return !!url && url.startsWith(chrome.runtime.getURL(""));
}

/** Run an action against an already-injected translator; `null` when there is none. */
async function runInTab(tabId: number, action: Action): Promise<boolean | null> {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [action],
    // Serialized into the page: it may only use its arguments and globals.
    // `async` so both browsers wait for the toggle to settle before replying.
    func: async (action: Action) => {
      const translator = (globalThis as TranslatorGlobal).lucidTranslator;
      if (!translator) return null;
      return action === "toggle" ? await translator.toggle() : translator.active;
    },
  });
  const failure = (frame as { error?: unknown } | undefined)?.error;
  if (failure !== undefined) throw failure instanceof Error ? failure : new Error(errorMessage(failure));
  const result: unknown = frame?.result;
  return typeof result === "boolean" ? result : null;
}

async function injectTranslator(tabId: number): Promise<void> {
  await chrome.scripting.insertCSS({ target: { tabId }, files: TRANSLATOR_STYLES });
  await chrome.scripting.executeScript({ target: { tabId }, files: [TRANSLATOR_SCRIPT] });
}

async function commandExtensionPage(tabId: number, action: Action): Promise<TranslationState> {
  const reply = (await chrome.runtime
    .sendMessage({ type: "translator", action, tabId } satisfies TranslatorCommand)
    .catch(() => undefined)) as TranslatorReply | undefined;
  return reply ? { ok: true, active: reply.active } : { ok: false, error: "This page can't be translated." };
}

const isFirefox = () => chrome.runtime.getURL("").startsWith("moz-extension:");

/**
 * Chrome blocks file:// pages until the user enables "Allow access to file
 * URLs". Firefox's `isAllowedFileSchemeAccess` always reports false, so it is
 * only consulted on Chrome.
 */
async function lacksFileAccess(url: string | undefined): Promise<boolean> {
  if (!url?.startsWith("file:") || isFirefox()) return false;
  const check = chrome.extension?.isAllowedFileSchemeAccess;
  return typeof check === "function" && !(await check());
}

export async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Serialize commands per tab: two quick toggles must not both see "not
// injected" and inject the translator twice.
const queues = new Map<number, Promise<unknown>>();

function serialized<T>(tabId: number, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(tabId) ?? Promise.resolve()).then(task, task);
  const settled = run.catch(() => {});
  queues.set(tabId, settled);
  void settled.then(() => {
    if (queues.get(tabId) === settled) queues.delete(tabId);
  });
  return run;
}

export async function commandTab(tab: chrome.tabs.Tab | undefined, action: Action): Promise<TranslationState> {
  const tabId = tab?.id;
  if (tabId === undefined) return { ok: false, error: "No active tab." };
  if (isExtensionPage(tab?.url)) return commandExtensionPage(tabId, action);
  return serialized(tabId, async (): Promise<TranslationState> => {
    try {
      const result = await runInTab(tabId, action);
      if (result !== null || action === "state") return { ok: true, active: result ?? false };
      await injectTranslator(tabId);
      return { ok: true, active: (await runInTab(tabId, "toggle")) ?? false };
    } catch (error) {
      if (await lacksFileAccess(tab?.url)) {
        if (action === "toggle") await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
        return { ok: false, error: "Allow access to file URLs for Lucid to translate local files." };
      }
      if (action === "toggle") console.info("Lucid: translation is unavailable on this page", error);
      if (tab?.url?.startsWith("file:")) {
        return { ok: false, error: "Enable \"Access local files\" for Lucid in about:addons → Permissions." };
      }
      return { ok: false, error: "Lucid can't run on this page." };
    }
  });
}
