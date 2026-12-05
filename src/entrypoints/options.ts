import { errorMessage, sendToBackground } from "../browser/messages.ts";
import { LANGUAGES, TRANSLATION_SCOPES, TRANSLATION_STYLES, VIEWER_THEMES } from "../browser/preferences.ts";
import { ENGINES, LLM_API_KEY_KEY, LLM_APIS } from "../translation/engines/config.ts";
import {
  bindSegmented,
  bindSelect,
  bindSwitch,
  bindText,
  buildTiles,
  createPreferenceStore,
  element,
  isFirefox,
} from "../ui/controls.ts";
import { showSample, translationPreview, viewerPreview } from "../ui/previews.ts";

const saved = element("saved");
let savedTimer: ReturnType<typeof setTimeout> | undefined;

function flashSaved(error?: unknown) {
  saved.textContent = error ? `Could not save: ${errorMessage(error)}` : "Saved";
  saved.classList.toggle("error", Boolean(error));
  saved.classList.add("show");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => saved.classList.remove("show"), error ? 5000 : 1400);
}

const store = await createPreferenceStore(flashSaved);

bindSelect(store, element<HTMLSelectElement>("target"), "target", LANGUAGES);
bindSelect(store, element<HTMLSelectElement>("translationScope"), "translationScope", TRANSLATION_SCOPES);
bindSelect(store, element<HTMLSelectElement>("engine"), "engine", ENGINES);
buildTiles(element("translationTheme"), TRANSLATION_STYLES, translationPreview);
buildTiles(element("viewerTheme"), VIEWER_THEMES, viewerPreview);
bindSegmented(store, element("translationTheme"), "translationTheme");
bindSegmented(store, element("viewerTheme"), "viewerTheme");
store.subscribe(values => showSample(document, values.target));
bindSelect(store, element<HTMLSelectElement>("llmApi"), "llmApi", LLM_APIS);
bindText(store, element<HTMLInputElement>("llmBaseUrl"), "llmBaseUrl");
bindText(store, element<HTMLInputElement>("llmModel"), "llmModel");
bindSwitch(store, element<HTMLButtonElement>("darkMode"), "darkMode");

const fallback = element<HTMLInputElement>("llmFallback");
fallback.addEventListener("change", () => void store.set("llmFallback", fallback.checked));

const llmConfig = element("llm-config");
const testResult = element("llm-test-result");
store.subscribe((values, changed) => {
  fallback.checked = values.llmFallback;
  llmConfig.setAttribute("aria-disabled", String(values.engine !== "llm"));
  if (changed.some(key => key.startsWith("llm") || key === "engine")) testResult.replaceChildren();
});

// ---- API key (local storage only) ----
const apiKey = element<HTMLInputElement>("llmApiKey");
const reveal = element<HTMLButtonElement>("reveal-key");
const storedKey = (await chrome.storage.local.get(LLM_API_KEY_KEY))[LLM_API_KEY_KEY];
apiKey.value = typeof storedKey === "string" ? storedKey : "";
apiKey.addEventListener("change", () => {
  chrome.storage.local.set({ [LLM_API_KEY_KEY]: apiKey.value.trim() }).then(() => flashSaved(), flashSaved);
});
reveal.addEventListener("click", () => {
  const show = apiKey.type === "password";
  apiKey.type = show ? "text" : "password";
  reveal.textContent = show ? "Hide" : "Show";
  reveal.setAttribute("aria-pressed", String(show));
});

// ---- connection test ----
const testButton = element<HTMLButtonElement>("llm-test");
testButton.addEventListener("click", async () => {
  // A field still being edited has not fired `change` yet.
  (document.activeElement as HTMLElement | null)?.blur();
  testButton.disabled = true;
  testResult.className = "result";
  testResult.textContent = "Translating a sample…";
  const response = await sendToBackground({ type: "test-engine" });
  testButton.disabled = false;
  testResult.className = `result ${response.ok ? "ok" : "fail"}`;
  if (!response.ok) {
    testResult.textContent = `Failed: ${response.error}`;
    return;
  }
  const meta = document.createElement("span");
  meta.className = "meta";
  meta.textContent = `${response.engine} · ${response.elapsedMs} ms`;
  testResult.replaceChildren(response.translation, meta);
});

// ---- shortcut ----
const commands = await chrome.commands.getAll();
const shortcut = commands.find(command => command.name === "toggle-translate")?.shortcut;
element("shortcut-key").textContent = shortcut || "Not set";
element("shortcut-help").textContent = isFirefox
  ? "Change it in about:addons → ⚙ → Manage Extension Shortcuts"
  : "Change it at chrome://extensions/shortcuts";

// ---- cache ----
const clearButton = element<HTMLButtonElement>("clear-cache");
const cacheStatus = element("cache-status");
clearButton.addEventListener("click", async () => {
  clearButton.disabled = true;
  const response = await sendToBackground({ type: "clear-cache" });
  clearButton.disabled = false;
  cacheStatus.textContent = response.ok
    ? `Cleared ${response.cleared.toLocaleString()} cached translations`
    : `Could not clear the cache: ${response.error}`;
});
