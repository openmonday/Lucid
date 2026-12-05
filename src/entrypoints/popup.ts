import { sendToBackground, type TranslationState } from "../browser/messages.ts";
import { LANGUAGES } from "../browser/preferences.ts";
import { ENGINES } from "../translation/engines/config.ts";
import {
  bindSegmented,
  bindSelect,
  bindSwitch,
  createPreferenceStore,
  element,
} from "../ui/controls.ts";

const toggle = element<HTMLButtonElement>("toggle");
const toggleLabel = element("toggle-label");
const toggleHint = element("toggle-hint");

function showState(state: TranslationState) {
  toggle.disabled = !state.ok;
  toggle.setAttribute("aria-pressed", String(state.ok && state.active));
  toggleLabel.textContent = state.ok && state.active ? "Show original" : "Translate this page";
  toggleHint.textContent = state.ok ? "" : state.error;
}

toggle.addEventListener("click", async () => {
  toggle.disabled = true;
  const state = await sendToBackground({ type: "toggle-translation" });
  if (state.ok) window.close();
  else showState(state);
});

element("open-settings").addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
  window.close();
});

void chrome.commands.getAll().then(commands => {
  const shortcut = commands.find(command => command.name === "toggle-translate")?.shortcut;
  element("shortcut-key").textContent = shortcut || "No shortcut";
});

void sendToBackground({ type: "translation-state" }).then(showState);

const store = await createPreferenceStore();
bindSelect(store, element<HTMLSelectElement>("target"), "target", LANGUAGES);
bindSegmented(store, element("scope"), "translationScope");
bindSwitch(store, element<HTMLButtonElement>("dark-switch"), "darkMode");
bindSegmented(store, element("translation-theme"), "translationTheme");
bindSegmented(store, element("viewer-theme"), "viewerTheme");
store.subscribe(values => {
  element("engine-label").textContent = values.engine === "llm"
    ? `LLM · ${values.llmModel}`
    : (ENGINES.find(([id]) => id === values.engine)?.[1] ?? "").replace(/\s*\(.*\)$/, "");
});
