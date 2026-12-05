import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSystemPrompt,
  buildUserPayload,
  chatText,
  parseTranslations,
  placeholderDiff,
  responseText,
  retryDelay,
  splitBatches,
} from "../src/translation/engines/llm.ts";
import { parseSession, readTranslation, splitText } from "../src/translation/engines/microsoft.ts";
import { LruCache } from "../src/translation/engines/cache.ts";
import { PROVIDERS, providerFor, signatureFor, translateTexts } from "../src/translation/engines/index.ts";

const settings = {
  engine: "llm",
  llmBaseUrl: "https://api.apikey.fan/v1",
  llmModel: "gpt-6.1-terra",
  llmApi: "responses",
  llmApiKey: "sk-test",
  llmFallback: true,
};

test("system prompt states the segment count and keeps placeholders", () => {
  const prompt = buildSystemPrompt("zh-Hans", 3);
  assert.match(prompt, /exactly 3 strings/);
  assert.match(prompt, /\[ZT_KEEP_<n>\]/);
  assert.match(prompt, /Chinese \(Simplified\)/);
});

test("the prompt carries no target-specific glossary", () => {
  assert.doesNotMatch(buildSystemPrompt("zh-Hans", 1), /->|glossary/i);
});

test("user payload is a JSON segment array", () => {
  assert.deepEqual(JSON.parse(buildUserPayload(["a", "b"])), { segments: ["a", "b"] });
});

test("parses plain, fenced, and chatty replies", () => {
  assert.deepEqual(parseTranslations('{"translations":["甲","乙"]}', 2), ["甲", "乙"]);
  assert.deepEqual(parseTranslations('```json\n{"translations":["甲"]}\n```', 1), ["甲"]);
  assert.deepEqual(parseTranslations('Here you go:\n{"translations":["甲"]}', 1), ["甲"]);
});

test("rejects replies with the wrong shape or count", () => {
  assert.equal(parseTranslations('{"translations":["甲"]}', 2), null);
  assert.equal(parseTranslations('{"translations":["甲",""]}', 2), null);
  assert.equal(parseTranslations('{"translations":["甲",3]}', 2), null);
  assert.equal(parseTranslations("no json here", 1), null);
});

test("extracts text from both gateway response shapes", () => {
  assert.equal(responseText({ output_text: "hi" }), "hi");
  assert.equal(
    responseText({ output: [{ content: [{ type: "output_text", text: "a" }, { type: "output_text", text: "b" }] }] }),
    "ab",
  );
  assert.equal(chatText({ choices: [{ message: { content: "hi" } }] }), "hi");
  assert.equal(chatText({ choices: [{ message: { content: [{ text: "hi" }] } }] }), "hi");
});

test("detects dropped and invented placeholders", () => {
  assert.deepEqual(placeholderDiff("see [ZT_KEEP_0] here", "看 [ZT_KEEP_0] 这里"), []);
  assert.deepEqual(placeholderDiff("see [ZT_KEEP_0]", "看 [ZT_KEEP_1]"), ["[ZT_KEEP_0]", "[ZT_KEEP_1]"]);
  assert.deepEqual(placeholderDiff("[ZT_KEEP_0][ZT_KEEP_0]", "[ZT_KEEP_0]"), []);
});

test("signatures separate models, protocols, and engines", () => {
  assert.notEqual(signatureFor(settings), signatureFor({ ...settings, llmModel: "other" }));
  assert.notEqual(signatureFor(settings), signatureFor({ ...settings, llmApi: "chat" }));
  assert.equal(signatureFor({ ...settings, engine: "microsoft" }), "microsoft");
});

test("registry resolves every advertised engine", () => {
  assert.deepEqual(PROVIDERS.map(provider => provider.id), ["microsoft", "llm"]);
  assert.equal(providerFor("llm").id, "llm");
  assert.throws(() => providerFor("nope"), /Unknown translation engine/);
});

test("an LLM without a key never reaches the network", async () => {
  await assert.rejects(
    translateTexts(["hello"], "zh-Hans", { ...settings, llmApiKey: "", llmFallback: false }),
    /API key/,
  );
});

test("blank blocks are skipped and keep their slot", async () => {
  const outcome = await translateTexts(["", "  "], "zh-Hans", settings);
  assert.deepEqual(outcome.translations, ["", ""]);
  assert.equal(outcome.fellBack, false);
});

test("batches respect both the segment and the character limits", () => {
  assert.deepEqual(splitBatches(["a", "b", "c"], 2, 100), [["a", "b"], ["c"]]);
  assert.deepEqual(splitBatches(["aaaa", "bbbb", "c"], 10, 6), [["aaaa"], ["bbbb", "c"]]);
  assert.deepEqual(splitBatches(["x".repeat(50)], 10, 6), [["x".repeat(50)]], "an oversized text still gets its own batch");
  assert.deepEqual(splitBatches([]), []);
});

test("retry delay honors Retry-After within bounds", () => {
  assert.equal(retryDelay(null), 800);
  assert.equal(retryDelay("2"), 2000);
  assert.equal(retryDelay("600"), 10_000);
  assert.equal(retryDelay("0"), 800);
  assert.equal(retryDelay("Wed, 21 Oct 2015 07:28:03 GMT", Date.parse("Wed, 21 Oct 2015 07:28:00 GMT")), 3000);
  assert.equal(retryDelay("soon"), 800);
});

test("Microsoft session parsing reads the page tokens", () => {
  const html = 'params_AbusePreventionHelper = [1700000000,"tok-en",3600000]; IG:"ABC123" <div data-iid="translator.5023">';
  assert.deepEqual(parseSession(html, "https://cn.bing.com/translator", 0), {
    origin: "https://cn.bing.com", ig: "ABC123", iid: "translator.5023",
    key: "1700000000", token: "tok-en", expires: 3_540_000,
  });
  assert.throws(() => parseSession("<html></html>", "https://www.bing.com/translator"), /session/);
});

test("Microsoft replies are read defensively", () => {
  assert.equal(readTranslation([{ translations: [{ text: "你好" }] }]), "你好");
  assert.equal(readTranslation([{ translations: [{ text: "  " }] }]), undefined);
  assert.equal(readTranslation({ statusCode: 205 }), undefined);
  assert.equal(readTranslation([]), undefined);
});

test("long texts split on sentence boundaries without cutting placeholders", () => {
  const sentence = "word ".repeat(9) + "end. ";
  const parts = splitText(sentence.repeat(10), 120);
  assert.ok(parts.every((part) => part.length <= 120));
  assert.equal(parts.join(""), sentence.repeat(10));

  const text = `${"a".repeat(95)} [ZT_KEEP_12] tail`;
  const pieces = splitText(text, 100);
  assert.equal(pieces.join(""), text);
  assert.ok(pieces.some((piece) => piece.includes("[ZT_KEEP_12]")), "the token stays whole");
  assert.deepEqual(splitText("short", 100), ["short"]);
});

test("the LRU cache evicts by recency, entry count, and characters", () => {
  const cache = new LruCache(3, 1_000);
  cache.set("a", "1");
  cache.set("b", "2");
  cache.set("c", "3");
  cache.get("a");
  cache.set("d", "4");
  assert.deepEqual(cache.toJSON().map(([key]) => key), ["c", "a", "d"], "b was least recently used");

  const small = new LruCache(100, 10);
  small.set("k1", "aaa");
  small.set("k2", "bbb");
  assert.equal(small.chars, 10);
  small.set("k3", "c");
  assert.deepEqual(small.toJSON().map(([key]) => key), ["k2", "k3"]);
  small.set("k2", "x");
  assert.equal(small.chars, 6, "replacing a value updates the budget");
  small.set("huge", "y".repeat(50));
  assert.equal(small.has("huge"), false, "an entry larger than the budget is not kept");

  const restored = new LruCache(2, 100, [["x", "1"], ["y", "2"], ["z", "3"]]);
  assert.deepEqual(restored.toJSON(), [["y", "2"], ["z", "3"]]);
});
