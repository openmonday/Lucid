import assert from "node:assert/strict";
import test from "node:test";
import { llmProvider, PROMPT_VERSION } from "../src/translation/engines/llm.ts";
import { microsoftProvider } from "../src/translation/engines/microsoft.ts";
import { TRANSLATOR_SCRIPT, TRANSLATOR_STYLES } from "../src/browser/tab-translator.ts";
import { createChrome, freshImport } from "./helpers/chrome.mjs";

async function loadBackground(t, options) {
  const chrome = createChrome(options);
  globalThis.chrome = chrome;
  t.after(() => { delete globalThis.chrome; });
  await freshImport("src/entrypoints/background.ts");
  assert.equal(chrome.listeners.message.length, 1);
  assert.equal(chrome.listeners.command.length, 1);
  const [onMessage] = chrome.listeners.message;
  const request = (message) => {
    const { promise, resolve } = Promise.withResolvers();
    assert.equal(onMessage(message, {}, resolve), true, "async responses must keep the message channel open");
    return promise;
  };
  return { chrome, onMessage, onCommand: chrome.listeners.command[0], request };
}

/** executeScript fake: `injected` flips once the translator file is injected. */
function fakeTranslator(chrome, { active = false } = {}) {
  let injected = false;
  chrome.scripting.executeScript.mock.mockImplementation(async ({ files, args }) => {
    if (files) {
      injected = true;
      return [{ frameId: 0 }];
    }
    if (!injected) return [{ frameId: 0, result: null }];
    if (args[0] === "toggle") active = !active;
    return [{ frameId: 0, result: active }];
  });
}

test("ignores unknown messages", async (t) => {
  const { onMessage } = await loadBackground(t);
  assert.equal(onMessage({ type: "unknown" }, {}, assert.fail), undefined);
  assert.equal(onMessage(undefined, {}, assert.fail), undefined);
});

test("injects the translator on first toggle and reuses it afterwards", async (t) => {
  const { chrome, request } = await loadBackground(t);
  fakeTranslator(chrome);

  assert.deepEqual(await request({ type: "translation-state" }), { ok: true, active: false });
  assert.equal(chrome.scripting.insertCSS.mock.callCount(), 0, "a state query never injects");

  assert.deepEqual(await request({ type: "toggle-translation" }), { ok: true, active: true });
  assert.deepEqual(chrome.scripting.insertCSS.mock.calls[0].arguments[0], { target: { tabId: 1 }, files: TRANSLATOR_STYLES });
  const injections = chrome.scripting.executeScript.mock.calls.filter((call) => call.arguments[0].files);
  assert.deepEqual(injections.map((call) => call.arguments[0].files), [[TRANSLATOR_SCRIPT]]);

  assert.deepEqual(await request({ type: "toggle-translation" }), { ok: true, active: false });
  assert.equal(chrome.scripting.insertCSS.mock.callCount(), 1, "the second toggle reuses the translator");
});

test("concurrent toggles in one tab inject only once", async (t) => {
  const { chrome, request } = await loadBackground(t);
  fakeTranslator(chrome);
  const results = await Promise.all([request({ type: "toggle-translation" }), request({ type: "toggle-translation" })]);
  assert.deepEqual(results, [{ ok: true, active: true }, { ok: true, active: false }]);
  assert.equal(chrome.scripting.insertCSS.mock.callCount(), 1);
});

test("the keyboard command toggles the tab it was pressed in", async (t) => {
  const { chrome, onCommand } = await loadBackground(t);
  fakeTranslator(chrome);
  onCommand("unrelated", { id: 7, url: "https://a.test/" });
  onCommand("toggle-translate", { id: 3, url: "https://b.test/" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const targets = chrome.scripting.executeScript.mock.calls.map((call) => call.arguments[0].target.tabId);
  assert.ok(targets.length && targets.every((id) => id === 3));
});

test("explains pages the translator cannot run on", async (t) => {
  const { chrome, request } = await loadBackground(t, { tabs: [{ id: 1, url: "https://chromewebstore.google.com/" }] });
  t.mock.method(console, "info", () => {});
  chrome.scripting.executeScript.mock.mockImplementation(async () => { throw new Error("Cannot access contents"); });
  assert.deepEqual(await request({ type: "toggle-translation" }), { ok: false, error: "Lucid can't run on this page." });
});

test("sends Chrome users to the file-access toggle for local files", async (t) => {
  const { chrome, request } = await loadBackground(t, { tabs: [{ id: 1, url: "file:///tmp/a.html" }] });
  chrome.extension.isAllowedFileSchemeAccess = async () => false;
  chrome.scripting.executeScript.mock.mockImplementation(async () => { throw new Error("Cannot access contents"); });

  const state = await request({ type: "translation-state" });
  assert.equal(state.ok, false);
  assert.match(state.error, /file URLs/);
  assert.equal(chrome.tabs.create.mock.callCount(), 0, "a state query never opens a tab");

  await request({ type: "toggle-translation" });
  assert.deepEqual(chrome.tabs.create.mock.calls[0].arguments, [{ url: "chrome://extensions/?id=lucid-test" }]);
});

test("addresses the Markdown viewer by message instead of injection", async (t) => {
  const viewer = "chrome-extension://lucid-test/viewer.html";
  const { chrome, request } = await loadBackground(t, { tabs: [{ id: 4, url: viewer }] });
  chrome.runtime.sendMessage.mock.mockImplementation(async () => ({ active: true }));
  assert.deepEqual(await request({ type: "toggle-translation" }), { ok: true, active: true });
  assert.deepEqual(chrome.runtime.sendMessage.mock.calls[0].arguments, [{ type: "translator", action: "toggle", tabId: 4 }]);
  assert.equal(chrome.scripting.executeScript.mock.callCount(), 0);

  chrome.runtime.sendMessage.mock.mockImplementation(async () => { throw new Error("no receiver"); });
  assert.equal((await request({ type: "translation-state" })).ok, false);
});

test("the stylesheet route responds on success and on every failure", { timeout: 5000 }, async (t) => {
  const { request } = await loadBackground(t);
  const message = { type: "fetch-stylesheet", url: "https://example.test/page.css" };
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("body {}", {
    headers: { "content-type": "text/css" },
  }));
  assert.deepEqual(await request(message), { ok: true, text: "body {}", contentType: "text/css" });
  assert.deepEqual(fetch.mock.calls[0].arguments, [message.url, { credentials: "omit" }]);

  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  assert.deepEqual(await request(message), { ok: false, error: "HTTP 404" });
  fetch.mock.mockImplementationOnce(async () => { throw new Error("network down"); });
  assert.deepEqual(await request(message), { ok: false, error: "network down" });

  const local = await request({ type: "fetch-stylesheet", url: "file:///etc/passwd" });
  assert.equal(local.ok, false);
  assert.equal(fetch.mock.callCount(), 3, "non-http URLs are never fetched");
});

test("rejects malformed translation requests", async (t) => {
  const { request } = await loadBackground(t);
  assert.deepEqual(await request({ type: "translate", texts: "hello" }), { ok: false, error: "Invalid translation request" });
  assert.deepEqual(await request({ type: "translate", texts: [1] }), { ok: false, error: "Invalid translation request" });
});

test("translation deduplicates misses and keeps fallback, model, and language cache entries separate", { timeout: 5000 }, async (t) => {
  const sync = { target: "ja", engine: "llm", llmModel: "first" };
  const { chrome, request } = await loadBackground(t, { sync, local: { "cache-v1": [] } });
  await request({ type: "clear-cache" });
  const llm = t.mock.method(llmProvider, "translate", async (texts, target, config) =>
    texts.map((text) => `${config.llmModel}:${target}:${text}`));
  llm.mock.mockImplementationOnce(async () => { throw new Error("temporarily unavailable"); });
  const bing = t.mock.method(microsoftProvider, "translate", async (texts) => texts.map((text) => `bing:${text}`));
  const saves = [];
  const set = chrome.storage.local.set;
  chrome.storage.local.set = async (values) => {
    await set(values);
    if (values["cache-v2"]) saves.shift()?.(values);
  };
  /** Resolves with the next debounced cache write. */
  const nextSave = () => new Promise((resolve) => saves.push(resolve));

  const translate = (...texts) => request({ type: "translate", texts });
  const expected = (...translations) => ({ ok: true, translations });

  assert.deepEqual(await translate("title", "subheading", "title"), expected("bing:title", "bing:subheading", "bing:title"));
  assert.deepEqual(bing.mock.calls[0].arguments[0], ["title", "subheading"]);
  // The fallback result is cached under Microsoft, so the LLM is asked again.
  assert.deepEqual(await translate("title"), expected("first:ja:title"));
  assert.deepEqual(await translate("title"), expected("first:ja:title"));
  assert.equal(llm.mock.callCount(), 2);

  sync.llmModel = "second";
  assert.deepEqual(await translate("title"), expected("second:ja:title"));
  sync.target = "de";
  assert.deepEqual(await translate("title"), expected("second:de:title"));
  assert.equal(chrome.storage.local.data["cache-v1"], undefined, "the pre-v2 cache is removed");

  const llmKey = (model, target) => [`llm:${model}:responses:p${PROMPT_VERSION}`, target, "title"].join("\0");
  assert.deepEqual(new Map((await nextSave())["cache-v2"]), new Map([
    [["microsoft", "ja", "title"].join("\0"), "bing:title"],
    [["microsoft", "ja", "subheading"].join("\0"), "bing:subheading"],
    [llmKey("first", "ja"), "first:ja:title"],
    [llmKey("second", "ja"), "second:ja:title"],
    [llmKey("second", "de"), "second:de:title"],
  ]));

  assert.deepEqual(await request({ type: "clear-cache" }), { ok: true, cleared: 5 });
  const saved = nextSave();
  assert.deepEqual(await translate("title"), expected("second:de:title"));
  assert.equal(llm.mock.callCount(), 5, "a cleared cache translates again");
  assert.equal((await saved)["cache-v2"].length, 1);
});

test("the engine test bypasses the cache and never falls back", async (t) => {
  const { request } = await loadBackground(t, { sync: { engine: "llm" } });
  const bing = t.mock.method(microsoftProvider, "translate", async (texts) => texts);
  const llm = t.mock.method(llmProvider, "translate", async () => { throw new Error("401: bad key"); });
  assert.deepEqual(await request({ type: "test-engine" }), { ok: false, error: "401: bad key" });
  assert.equal(bing.mock.callCount(), 0);

  llm.mock.mockImplementation(async (texts) => texts.map(() => "函数式核心，命令式外壳"));
  const result = await request({ type: "test-engine" });
  assert.equal(result.ok, true);
  assert.equal(result.translation, "函数式核心，命令式外壳");
  assert.equal(result.engine, llmProvider.label);
  assert.equal(typeof result.elapsedMs, "number");
});

test("Firefox never gets sent to chrome://extensions", async (t) => {
  const { chrome, request } = await loadBackground(t, { tabs: [{ id: 1, url: "file:///tmp/a.html" }] });
  chrome.runtime.getURL = (path) => `moz-extension://uuid/${path}`;
  chrome.extension.isAllowedFileSchemeAccess = async () => false; // Firefox always answers false.
  t.mock.method(console, "info", () => {});
  chrome.scripting.executeScript.mock.mockImplementation(async () => { throw new Error("Missing host permission"); });
  const state = await request({ type: "toggle-translation" });
  assert.match(state.error, /Access local files/);
  assert.equal(chrome.tabs.create.mock.callCount(), 0);
});
