import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  onPreferencesChanged,
  parsePreference,
} from "../src/browser/preferences.ts";
import { loadEngineSettings, saveEngineSettings } from "../src/translation/engines/settings.ts";
import { createChrome } from "./helpers/chrome.mjs";

function installChrome(t, options) {
  const chrome = createChrome(options);
  globalThis.chrome = chrome;
  t.after(() => { delete globalThis.chrome; });
  return chrome;
}

test("invalid or missing stored values fall back to defaults", () => {
  assert.equal(parsePreference("target", "ja"), "ja");
  assert.equal(parsePreference("target", "klingon"), DEFAULT_PREFERENCES.target);
  assert.equal(parsePreference("translationScope", "all"), "all");
  assert.equal(parsePreference("translationScope", 3), "main");
  assert.equal(parsePreference("darkMode", false), false);
  assert.equal(parsePreference("darkMode", "false"), true);
  assert.equal(parsePreference("llmModel", "  gpt  "), "gpt");
  assert.equal(parsePreference("llmModel", "   "), DEFAULT_PREFERENCES.llmModel);
  assert.equal(parsePreference("engine", "deepl"), "microsoft");
});

test("loads every preference, or only the requested keys", async (t) => {
  installChrome(t, { sync: { target: "de", viewerTheme: "claude", engine: "bogus", unrelated: 1 } });
  const all = await loadPreferences();
  assert.deepEqual(all, { ...DEFAULT_PREFERENCES, target: "de", viewerTheme: "claude" });
  assert.deepEqual(await loadPreferences("target", "darkMode"), { target: "de", darkMode: true });
});

test("change events are validated and limited to preferences", async (t) => {
  const chrome = installChrome(t);
  const seen = [];
  const unsubscribe = onPreferencesChanged((changes) => seen.push(changes));
  await chrome.storage.sync.set({ target: "ko", translationTheme: "neon" });
  await chrome.storage.sync.set({ unrelated: true });
  await chrome.storage.local.set({ target: "fr" });
  unsubscribe();
  await chrome.storage.sync.set({ target: "en" });
  assert.deepEqual(seen, [{ target: "ko", translationTheme: "default" }]);
});

test("the API key stays in local storage and never reaches sync", async (t) => {
  const chrome = installChrome(t);
  await saveEngineSettings({
    engine: "llm", llmBaseUrl: " https://llm.test/v1 ", llmModel: "m", llmApi: "chat", llmApiKey: " sk-1 ", llmFallback: false,
  });
  assert.equal(chrome.storage.sync.data.llmApiKey, undefined);
  assert.equal(chrome.storage.local.data.llmApiKey, "sk-1");
  assert.deepEqual(await loadEngineSettings(), {
    engine: "llm", llmBaseUrl: "https://llm.test/v1", llmModel: "m", llmApi: "chat", llmApiKey: "sk-1", llmFallback: false,
  });
});
