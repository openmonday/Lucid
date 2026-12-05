import { errorMessage } from "../../browser/messages.ts";
import type { EngineId, EngineSettings } from "./config.ts";
import { llmProvider } from "./llm.ts";
import { microsoftProvider } from "./microsoft.ts";
import type { TranslationProvider } from "./types.ts";

/**
 * Engine registry. To add a backend, write a `TranslationProvider` module and
 * append it here plus to `ENGINES` in `./config.ts` (the options page renders
 * that list). Translation callers use the registry rather than choosing providers.
 */
export const PROVIDERS: readonly TranslationProvider[] = [microsoftProvider, llmProvider];

export function providerFor(engine: EngineId): TranslationProvider {
  const provider = PROVIDERS.find(candidate => candidate.id === engine);
  if (!provider) throw new Error(`Unknown translation engine: ${engine}`);
  return provider;
}

/** Cache key prefix for the engine a run would use before any fallback. */
export function signatureFor(settings: EngineSettings): string {
  return providerFor(settings.engine).signature(settings);
}

export interface TranslateOutcome {
  translations: string[];
  /** Signature of the engine that produced these translations. */
  signature: string;
  /** True when the configured engine failed and Microsoft Translator answered. */
  fellBack: boolean;
}

export interface TranslateOptions {
  /** Allow falling back to Microsoft Translator. Defaults to the user's setting. */
  fallback?: boolean;
}

export async function translateTexts(
  texts: string[],
  target: string,
  settings: EngineSettings,
  { fallback = settings.llmFallback }: TranslateOptions = {},
): Promise<TranslateOutcome> {
  // Empty blocks would confuse a batch protocol; keep their slots and skip them.
  const indexes = texts.flatMap((text, index) => (text.trim() ? [index] : []));
  const payload = indexes.map(index => texts[index] ?? "");
  const primary = providerFor(settings.engine);
  if (!payload.length) return merge(texts, indexes, [], primary.signature(settings), false);

  try {
    const translated = await primary.translate(payload, target, settings);
    return merge(texts, indexes, translated, primary.signature(settings), false);
  } catch (error) {
    if (!fallback || primary.id === microsoftProvider.id) throw error;
    try {
      const translated = await microsoftProvider.translate(payload, target, settings);
      return merge(texts, indexes, translated, microsoftProvider.signature(settings), true);
    } catch (fallbackError) {
      throw new Error(
        `${primary.label} failed (${errorMessage(error)}); Microsoft Translator also failed (${errorMessage(fallbackError)})`,
      );
    }
  }
}

function merge(
  texts: string[],
  indexes: number[],
  translated: string[],
  signature: string,
  fellBack: boolean,
): TranslateOutcome {
  if (translated.length !== indexes.length) {
    throw new Error(`Engine returned ${translated.length} translations for ${indexes.length} blocks`);
  }
  const translations = texts.map(() => "");
  indexes.forEach((index, position) => {
    translations[index] = translated[position] ?? "";
  });
  return { translations, signature, fellBack };
}
