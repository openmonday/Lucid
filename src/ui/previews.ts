import type { TranslationStyle, ViewerTheme } from "../browser/preferences.ts";

/**
 * Live previews for the style pickers. Translation tiles use the real
 * translator.css, so a tile looks exactly like the lines on a page; viewer
 * tiles use the swatches in ui.css.
 */

/** A short source line and its translation, in the user's target language. */
const SAMPLES: Record<string, readonly [source: string, translation: string]> = {
  "zh-Hans": ["Moon over sea", "海上生明月"],
  "zh-Hant": ["Moon over sea", "海上生明月"],
  en: ["海上生明月", "Moon over sea"],
  ja: ["Moon over sea", "海上の明月"],
  ko: ["Moon over sea", "바다 위 밝은 달"],
  fr: ["Moon over sea", "Lune sur la mer"],
  de: ["Moon over sea", "Mond über dem Meer"],
  es: ["Moon over sea", "Luna sobre el mar"],
  ru: ["Moon over sea", "Луна над морем"],
};

const span = (className: string, text = "") => {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
};

export function translationPreview(style: TranslationStyle): HTMLElement {
  const sample = span("tr-sample");
  sample.dataset.btTheme = style;
  const line = span("bt-t");
  line.append(span("bt-tx"));
  sample.append(span("tr-src"), line);
  return sample;
}

/** Fill every translation preview under `root` with the sample for `target`. */
export function showSample(root: ParentNode, target: string): void {
  const [source, translation] = SAMPLES[target] ?? SAMPLES["zh-Hans"]!;
  root.querySelectorAll(".tr-src").forEach(node => (node.textContent = source));
  root.querySelectorAll(".tr-sample .bt-tx").forEach(node => (node.textContent = translation));
}

export function viewerPreview(theme: ViewerTheme): HTMLElement {
  const sample = span("vw-sample");
  sample.dataset.vw = theme;
  sample.append(span("vw-glyph", "Aa"), span("vw-line"), span("vw-line short"));
  return sample;
}
