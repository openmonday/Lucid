import { sendToBackground } from "../../browser/messages.ts";
import {
  loadPreferences,
  onPreferencesChanged,
  type Preferences,
} from "../../browser/preferences.ts";
import type { TranslatorHandle } from "../../browser/tab-translator.ts";
import {
  candidateKey,
  collectBlocks,
  contentRoot,
  extractBlock,
  TRANSLATION_CLASS as CLASS,
  type BlockCandidate,
  type TranslationBlock,
} from "./content-blocks.ts";
import { renderRichText } from "./math.ts";

const BATCH_ITEMS = 16;
const BATCH_CHARS = 6_000;
const MAX_IN_FLIGHT = 2;
const FLUSH_DELAY = 120;
const SCAN_DELAY = 400;
const VISIBILITY_MARGIN = "300px 0px";

type Settings = Pick<Preferences, "target" | "translationScope">;

interface Job {
  block: TranslationBlock;
  line: HTMLElement;
}

/** translator.css keys every style off `data-bt-theme` on an ancestor. */
function applyTheme(style: Preferences["translationTheme"]) {
  document.documentElement.dataset.btTheme = style;
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** True when a mutation only touched Lucid's own translation lines. */
function isOwnMutation(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(`.${CLASS}`)) return true;
  return [...record.addedNodes, ...record.removedNodes].every(
    node => node instanceof Element && node.classList.contains(CLASS),
  );
}

/** Put a translation line under its source: inside a whole block, or right after an inline run. */
function placeLine(block: TranslationBlock, line: HTMLElement): boolean {
  const last = block.nodes?.at(-1);
  if (!last) {
    block.el.append(line);
    return true;
  }
  if (!last.isConnected) return false;
  last.parentNode?.insertBefore(line, last.nextSibling);
  return true;
}

/**
 * Bilingual page translation. Blocks are discovered on load and on DOM
 * changes, but only blocks scrolled near the viewport are sent, in batches,
 * with at most MAX_IN_FLIGHT requests outstanding.
 */
export function createPageTranslator(): TranslatorHandle {
  let active = false;
  let settings: Settings | undefined;
  let io: IntersectionObserver | undefined;
  let mo: MutationObserver | undefined;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let queue: Job[] = [];
  let inFlight = 0;
  let generation = 0;
  let seen = new WeakSet<Node>();
  // Observed elements and the candidates waiting for them to scroll into view.
  let waiting = new Map<Element, BlockCandidate[]>();

  function scan() {
    if (!active || !settings) return;
    // Single-page apps replace content wholesale; stop watching what they dropped.
    for (const el of waiting.keys()) {
      if (el.isConnected) continue;
      io?.unobserve(el);
      waiting.delete(el);
    }
    const root = contentRoot(settings.translationScope);
    if (!root?.isConnected) return;
    for (const candidate of collectBlocks(root, settings.translationScope, seen)) {
      seen.add(candidateKey(candidate));
      const list = waiting.get(candidate.el);
      if (list) list.push(candidate);
      else {
        waiting.set(candidate.el, [candidate]);
        io?.observe(candidate.el);
      }
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, SCAN_DELAY);
  }

  function enqueue(job: Job) {
    job.line.dataset.state = "loading";
    job.line.removeAttribute("title");
    job.line.textContent = "\u00a0";
    queue.push(job);
    clearTimeout(flushTimer);
    flushTimer = setTimeout(pump, FLUSH_DELAY);
  }

  function onVisible(entries: IntersectionObserverEntry[]) {
    if (!settings) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      io?.unobserve(entry.target);
      const candidates = waiting.get(entry.target) ?? [];
      waiting.delete(entry.target);
      for (const candidate of candidates) {
        const block = extractBlock(candidate, settings.translationScope, settings.target);
        if (!block) continue;
        const line = document.createElement("span");
        line.className = CLASS;
        line.setAttribute("translate", "no");
        if (placeLine(block, line)) enqueue({ block, line });
      }
    }
  }

  function nextBatch(): Job[] {
    const batch: Job[] = [];
    let size = 0;
    for (let job = queue[0]; job; job = queue[0]) {
      const length = job.block.text.length;
      if (batch.length && (batch.length >= BATCH_ITEMS || size + length > BATCH_CHARS)) break;
      batch.push(job);
      size += length;
      queue.shift();
    }
    return batch;
  }

  function pump() {
    while (active && inFlight < MAX_IN_FLIGHT && queue.length) {
      void send(nextBatch(), generation);
    }
  }

  async function send(batch: Job[], requestGeneration: number) {
    inFlight++;
    try {
      const response = await sendToBackground({ type: "translate", texts: batch.map(job => job.block.text) });
      if (requestGeneration !== generation) return;
      batch.forEach((job, index) => {
        if (response.ok) render(job, response.translations[index] ?? "");
        else fail(job, response.error);
      });
    } finally {
      if (requestGeneration === generation) {
        inFlight--;
        pump();
      }
    }
  }

  function render({ block, line }: Job, translated: string) {
    if (!line.isConnected) return;
    // Text that is already in the target language comes back unchanged; a
    // duplicate line under it would only add noise.
    if (!translated.trim() || normalize(translated) === normalize(block.text)) {
      line.remove();
      return;
    }
    line.removeAttribute("data-state");
    // Inline wrapper so styles such as a highlighter or wavy underline follow
    // each wrapped line of text instead of the block's rectangle.
    const text = document.createElement("span");
    text.className = `${CLASS}x`;
    renderRichText(text, translated, block.replacements);
    line.replaceChildren(text);
  }

  function fail(job: Job, error: string) {
    const { line } = job;
    if (!line.isConnected) return;
    line.dataset.state = "error";
    line.title = "Click to retry";
    line.textContent = `Translation failed: ${error}`;
    line.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (active) enqueue(job);
    }, { once: true });
  }

  async function enable() {
    if (active) return;
    active = true;
    const requestGeneration = generation;
    const loaded = await loadPreferences("target", "translationScope", "translationTheme");
    if (requestGeneration !== generation) return;
    settings = loaded;
    applyTheme(loaded.translationTheme);
    io = new IntersectionObserver(onVisible, { rootMargin: VISIBILITY_MARGIN });
    mo = new MutationObserver(records => {
      if (!records.every(isOwnMutation)) scheduleScan();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    scan();
  }

  function disable() {
    active = false;
    generation++;
    queue = [];
    inFlight = 0;
    io?.disconnect();
    mo?.disconnect();
    io = mo = undefined;
    clearTimeout(scanTimer);
    clearTimeout(flushTimer);
    document.querySelectorAll(`.${CLASS}`).forEach(line => line.remove());
    delete document.documentElement.dataset.btTheme;
    seen = new WeakSet();
    waiting = new Map();
  }

  onPreferencesChanged(changes => {
    if (changes.translationTheme && active) applyTheme(changes.translationTheme);
    // Anything that changes what the lines would say re-translates the page.
    const stale = ["translationScope", "target", "engine", "llmModel", "llmApi"] as const;
    if (active && stale.some(key => key in changes)) {
      disable();
      void enable();
    }
  });

  return {
    get active() {
      return active;
    },
    async toggle() {
      if (active) disable();
      else await enable();
      return active;
    },
  };
}
