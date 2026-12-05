import type { TranslatorGlobal } from "../browser/tab-translator.ts";
import { createPageTranslator } from "../translation/page/dom-translator.ts";

// Injected into a tab by the background script the first time translation is
// turned on. Later commands reach the translator through this global in the
// extension's isolated world, never the page's own scripts.
const scope = globalThis as TranslatorGlobal;
scope.lucidTranslator ??= createPageTranslator();
