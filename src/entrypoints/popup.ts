import { sendToBackground, type TranslationState } from "../browser/messages.ts";
import { LANGUAGES, TRANSLATION_STYLES, VIEWER_THEMES } from "../browser/preferences.ts";
import { ENGINES } from "../translation/engines/config.ts";
import {
  bindSegmented,
  bindSelect,
  bindSwitch,
  buildTiles,
  choiceLabel,
  createPreferenceStore,
  element,
} from "../ui/controls.ts";
import { showSample, translationPreview, viewerPreview } from "../ui/previews.ts";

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
buildTiles(element("translation-theme"), TRANSLATION_STYLES, translationPreview);
buildTiles(element("viewer-theme"), VIEWER_THEMES, viewerPreview);
bindSegmented(store, element("translation-theme"), "translationTheme");
bindSegmented(store, element("viewer-theme"), "viewerTheme");
store.subscribe(values => {
  showSample(document, values.target);
  element("translation-current").textContent = choiceLabel(TRANSLATION_STYLES, values.translationTheme);
  element("viewer-current").textContent = choiceLabel(VIEWER_THEMES, values.viewerTheme);
  element("engine-label").textContent = values.engine === "llm"
    ? `LLM · ${values.llmModel}`
    : (ENGINES.find(([id]) => id === values.engine)?.[1] ?? "").replace(/\s*\(.*\)$/, "");
});

// Bring the selected tile into view whenever a picker opens.
for (const picker of document.querySelectorAll<HTMLDetailsElement>("details.pick")) {
  picker.addEventListener("toggle", () => {
    if (picker.open) picker.querySelector(".tile.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}
