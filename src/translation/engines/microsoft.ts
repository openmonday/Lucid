// Microsoft Translator via the public Bing Translator page.
// Adapted from agent/plugins/pi-bridge/src/core/translator.ts for an MV3 service worker:
// the browser cookie jar replaces manual Cookie handling, and Origin/Referer are set by rules.json.
import pLimit from "p-limit";
import { PLACEHOLDER_PREFIX } from "../placeholders.ts";
import type { TranslationProvider } from "./types.ts";

const PAGE = "https://www.bing.com/translator";
const AUTH_MARGIN = 60_000;
const AUTH_TIMEOUT = 15_000;
const REQUEST_TIMEOUT = 25_000;
const CONCURRENCY = 4;
const MAX_REQUEST = 4_000;

interface Session { origin: string; ig: string; iid: string; key: string; token: string; expires: number }
/** The session token was rejected or expired; re-authenticate once and retry. */
class StaleSession extends Error {}

export function parseSession(html: string, page: string, now = Date.now()): Session {
  const abuse = /params_AbusePreventionHelper\s*=\s*\[\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*]/.exec(html);
  const ig = /IG\s*:\s*"([A-Fa-f0-9]+)"/.exec(html);
  const iid = /data-iid\s*=\s*"([^"]+)"/.exec(html);
  if (!abuse?.[1] || !abuse[2] || !abuse[3] || !ig?.[1] || !iid?.[1]) {
    throw new Error("Could not read the Microsoft Translator session");
  }
  return {
    origin: new URL(page).origin,
    ig: ig[1],
    iid: iid[1],
    key: abuse[1],
    token: abuse[2],
    expires: now + Math.max(60_000, Number(abuse[3]) - AUTH_MARGIN),
  };
}

async function loadSession(): Promise<Session> {
  const response = await fetch(PAGE, { credentials: "include", signal: AbortSignal.timeout(AUTH_TIMEOUT) });
  if (!response.ok) throw new Error(`Microsoft Translator page returned HTTP ${response.status}`);
  return parseSession(await response.text(), response.url || PAGE);
}

/** Read the translated text out of a `ttranslatev3` reply. */
export function readTranslation(data: unknown): string | undefined {
  if (!Array.isArray(data)) return undefined;
  const first = data[0] as { translations?: { text?: unknown }[] } | undefined;
  const text = first?.translations?.[0]?.text;
  return typeof text === "string" && text.trim() ? text : undefined;
}

async function request(text: string, target: string, session: Session): Promise<string> {
  const url = new URL("/ttranslatev3", session.origin);
  url.searchParams.set("isVertical", "1");
  url.searchParams.set("IG", session.ig);
  url.searchParams.set("IID", session.iid);
  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: session.token, key: session.key, text, fromLang: "auto-detect", to: target }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  });
  if (response.status === 401 || response.status === 403) throw new StaleSession(`HTTP ${response.status}`);
  if (!response.ok) throw new Error(`Microsoft Translator returned HTTP ${response.status}`);
  const raw = await response.text();
  if (!raw.trim()) throw new StaleSession("empty response");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new StaleSession("invalid response (session may have expired)");
  }
  const translated = readTranslation(data);
  if (translated === undefined) throw new StaleSession("empty translation");
  return translated;
}

/**
 * Split text longer than one request allows, preferring paragraph, sentence,
 * then word boundaries, and never cutting through a placeholder token.
 */
export function splitText(text: string, limit = MAX_REQUEST): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit + 1);
    let end = Math.max(
      window.lastIndexOf("\n\n"),
      window.lastIndexOf(". "),
      window.lastIndexOf("\u3002"),
      window.lastIndexOf(" "),
    );
    if (end < limit / 2) end = limit;
    const open = rest.lastIndexOf(PLACEHOLDER_PREFIX, end);
    if (open > 0 && rest.indexOf("]", open) >= end) end = open;
    if (end <= 0) end = limit;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) parts.push(rest);
  return parts;
}

let session: Session | undefined;
let loading: Promise<Session> | undefined;

function authenticate(force = false): Promise<Session> {
  if (force) session = undefined;
  if (session && Date.now() < session.expires) return Promise.resolve(session);
  loading ??= loadSession()
    .then(fresh => (session = fresh))
    .finally(() => { loading = undefined; });
  return loading;
}

async function translateText(text: string, target: string): Promise<string> {
  if (!text.trim()) return text;
  for (let attempt = 0; ; attempt++) {
    const current = await authenticate(attempt > 0);
    try {
      return await request(text, target, current);
    } catch (error) {
      if (attempt === 0 && error instanceof StaleSession) continue;
      throw error;
    }
  }
}

// One limiter for the whole background: concurrent pages share Bing's rate budget.
const limit = pLimit(CONCURRENCY);
// Chinese and Japanese do not separate sentences with spaces.
const joinerFor = (target: string) => (/^(zh|ja)\b/.test(target) ? "" : " ");

async function translateMany(texts: string[], target: string): Promise<string[]> {
  return Promise.all(texts.map(async text => {
    const parts = splitText(text);
    const translated = await Promise.all(parts.map(part => limit(translateText, part, target)));
    return translated.map(part => part.trim()).join(joinerFor(target));
  }));
}

/** Free default engine: no key, no quota, and the same endpoint as Bing's page. */
export const microsoftProvider: TranslationProvider = {
  id: "microsoft",
  label: "Microsoft Translator",
  signature: () => "microsoft",
  translate: translateMany,
};
