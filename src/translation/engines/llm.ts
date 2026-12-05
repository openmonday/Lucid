import pLimit from "p-limit";
import { languageName } from "../../browser/preferences.ts";
import { PLACEHOLDER } from "../placeholders.ts";
import type { EngineSettings } from "./config.ts";
import { ConfigError, type TranslationProvider } from "./types.ts";

/**
 * LLM backend speaking either the OpenAI Responses API or the older chat
 * completions API, so any OpenAI-compatible gateway can be used.
 *
 * Blocks are sent as one JSON request per batch: one round trip for up to
 * MAX_SEGMENTS blocks keeps latency and token overhead down (a system prompt
 * per block would dominate a short article).
 */

/** Bump on any prompt or protocol change; part of the cache signature. */
export const PROMPT_VERSION = 2;
const MAX_SEGMENTS = 12;
const MAX_CHARS = 4_000;
const CONCURRENCY = 2;
const TIMEOUT = 45_000;
const RETRY_DELAY = 800;
const MAX_RETRY_DELAY = 10_000;

export function buildSystemPrompt(target: string, count: number): string {
  return [
    `You translate web page text into ${languageName(target)}.`,
    "",
    "Rules:",
    `1. Reply with JSON only: {"translations": [...]} containing exactly ${count} strings, in input order.`,
    "2. Translate faithfully and readably. Never add notes, explanations, transliterations, or extra sentences.",
    "3. Copy these verbatim: [ZT_KEEP_<n>] placeholders, URLs, e-mail addresses, numbers and units, inline code, code identifiers (snake_case, camelCase, kebab-case, dotted.paths, foo()), and product/API/language names.",
    "4. Use established software-engineering terminology instead of word-by-word renderings. Headings and short labels are terminology, not prose to paraphrase.",
    "5. Preserve the paragraph count: one input segment yields one output string.",
  ].join("\n");
}

export function buildUserPayload(segments: string[]): string {
  return JSON.stringify({ segments });
}

/** Extract the translations array from a model reply, or null when unusable. */
export function parseTranslations(raw: string, expected: number): string[] | null {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const list = (data as { translations?: unknown } | null)?.translations;
  if (!Array.isArray(list) || list.length !== expected) return null;
  if (!list.every(item => typeof item === "string" && item.trim() !== "")) return null;
  return list as string[];
}

/** Placeholders the translation dropped or invented. Empty means intact. */
export function placeholderDiff(source: string, translated: string): string[] {
  const of = (text: string) => new Set(text.match(PLACEHOLDER) ?? []);
  const wanted = of(source);
  const found = of(translated);
  return [
    ...[...wanted].filter(token => !found.has(token)),
    ...[...found].filter(token => !wanted.has(token)),
  ].sort();
}

/** Group texts into requests bounded by segment count and total characters. */
export function splitBatches(texts: string[], maxSegments = MAX_SEGMENTS, maxChars = MAX_CHARS): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let size = 0;
  for (const text of texts) {
    if (batch.length && (batch.length >= maxSegments || size + text.length > maxChars)) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(text);
    size += text.length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** Delay before a retry: the server's `Retry-After` when present, within bounds. */
export function retryDelay(header: string | null, now = Date.now()): number {
  if (!header) return RETRY_DELAY;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  return Number.isFinite(delay) ? Math.min(MAX_RETRY_DELAY, Math.max(RETRY_DELAY, delay)) : RETRY_DELAY;
}

async function postJson(url: string, key: string, body: unknown): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (response.ok) return response.json();

    const detail = (await response.text().catch(() => "")).slice(0, 300).trim();
    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && attempt === 0) {
      await new Promise(resolve => setTimeout(resolve, retryDelay(response.headers.get("retry-after"))));
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new ConfigError(`LLM ${response.status}: check the API key${detail ? ` (${detail})` : ""}`);
    }
    throw new Error(`LLM ${response.status}${detail ? `: ${detail}` : ""}`);
  }
}

export function responseText(data: unknown): string {
  const payload = (data ?? {}) as { output_text?: unknown; output?: unknown };
  if (typeof payload.output_text === "string") return payload.output_text;
  // Some gateways omit the convenience field; walk the raw Responses output.
  if (!Array.isArray(payload.output)) return "";
  const parts: string[] = [];
  for (const item of payload.output) {
    const content = (item as { content?: unknown } | null)?.content;
    if (!Array.isArray(content)) continue;
    for (const piece of content) {
      const text = (piece as { text?: unknown } | null)?.text;
      if (typeof text === "string") parts.push(text);
    }
  }
  return parts.join("");
}

export function chatText(data: unknown): string {
  const choices = (data as { choices?: unknown } | null)?.choices;
  if (!Array.isArray(choices)) return "";
  const content = (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map(part => (part as { text?: unknown } | null)?.text)
    .filter((text): text is string => typeof text === "string")
    .join("");
}

function requestBody(settings: EngineSettings, system: string, user: string) {
  if (settings.llmApi === "chat") {
    return {
      model: settings.llmModel,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    };
  }
  return {
    model: settings.llmModel,
    instructions: system,
    input: user,
    max_output_tokens: 8_000,
  };
}

async function requestTranslations(segments: string[], target: string, settings: EngineSettings) {
  const base = settings.llmBaseUrl.replace(/\/+$/, "");
  const url = settings.llmApi === "chat" ? `${base}/chat/completions` : `${base}/responses`;
  const body = requestBody(settings, buildSystemPrompt(target, segments.length), buildUserPayload(segments));
  const data = await postJson(url, settings.llmApiKey, body);
  return parseTranslations(settings.llmApi === "chat" ? chatText(data) : responseText(data), segments.length);
}

const intact = (source: string, translated: string | undefined): translated is string =>
  translated !== undefined && placeholderDiff(source, translated).length === 0;

async function translateBatch(segments: string[], target: string, settings: EngineSettings): Promise<string[]> {
  const parsed = await requestTranslations(segments, target, settings);
  // One bad segment should not cost the whole batch: retry the failures alone,
  // which also gives the model the best chance of keeping placeholders intact.
  // Retries run one at a time so a wholly unparsable reply cannot burst the API.
  const results: string[] = [];
  for (const [index, segment] of segments.entries()) {
    const translated = parsed?.[index];
    if (intact(segment, translated)) {
      results.push(translated);
      continue;
    }
    const single = (await requestTranslations([segment], target, settings))?.[0];
    if (!intact(segment, single)) throw new Error("LLM returned an unusable translation");
    results.push(single);
  }
  return results;
}

// Shared across calls so several tabs translating at once stay within the budget.
const limit = pLimit(CONCURRENCY);

export const llmProvider: TranslationProvider = {
  id: "llm",
  label: "Custom LLM (OpenAI-compatible)",

  signature: settings => `llm:${settings.llmModel}:${settings.llmApi}:p${PROMPT_VERSION}`,

  async translate(texts, target, settings) {
    if (!settings.llmApiKey) throw new ConfigError("Add an LLM API key in the Lucid options page");
    if (!settings.llmBaseUrl || !settings.llmModel) throw new ConfigError("Set the LLM base URL and model");
    const results = await limit.map(splitBatches(texts), batch => translateBatch(batch, target, settings));
    return results.flat();
  },
};
