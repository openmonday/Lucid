import { loadPreferences, savePreferences } from "../../browser/preferences.ts";
import { LLM_API_KEY_KEY, type EngineSettings } from "./config.ts";

/**
 * Settings live in two places on purpose:
 * - `chrome.storage.sync` for non-secret preferences, so they follow the user
 *   across devices;
 * - `chrome.storage.local` for the API key, so a credential is never uploaded
 *   to the browser profile's sync account.
 */
export async function loadEngineSettings(): Promise<EngineSettings> {
  const [sync, local] = await Promise.all([
    loadPreferences("engine", "llmBaseUrl", "llmModel", "llmApi", "llmFallback"),
    chrome.storage.local.get(LLM_API_KEY_KEY),
  ]);
  const key = local[LLM_API_KEY_KEY];
  return { ...sync, llmApiKey: typeof key === "string" ? key.trim() : "" };
}

export async function saveEngineSettings(settings: EngineSettings): Promise<void> {
  const { llmApiKey, ...sync } = settings;
  await Promise.all([
    savePreferences({ ...sync, llmBaseUrl: sync.llmBaseUrl.trim(), llmModel: sync.llmModel.trim() }),
    chrome.storage.local.set({ [LLM_API_KEY_KEY]: llmApiKey.trim() }),
  ]);
}
