import assert from "node:assert/strict";
import test from "node:test";
import {
  candidateKey,
  collectBlocks,
  contentRoot,
  extractBlock,
  needsTranslation,
} from "../src/translation/page/content-blocks.ts";
import { renderRichText } from "../src/translation/page/math.ts";
import { installDom } from "./helpers/dom.mjs";

/** Collect and extract every block under `root`, as plain texts. */
function texts(root, scope = "main", target = "zh-Hans") {
  return collectBlocks(root, scope, new WeakSet())
    .map((candidate) => extractBlock(candidate, scope, target)?.text)
    .filter(Boolean);
}

test("paragraphs are units; inline code and math become placeholders", (t) => {
  installDom(t, { html: "<main><h1>Getting started</h1><p>Run <code>npm test</code> to check $x^2$.</p></main>" });
  const [heading, paragraph] = collectBlocks(document.querySelector("main"), "main", new WeakSet());
  assert.equal(extractBlock(heading, "main", "zh-Hans").text, "Getting started");
  const block = extractBlock(paragraph, "main", "zh-Hans");
  assert.equal(block.text, "Run [ZT_KEEP_0] to check [ZT_KEEP_1].");
  assert.deepEqual(block.replacements, [
    { type: "text", value: "npm test" },
    { type: "math", value: { tex: "x^2", displayMode: false } },
  ]);
});

test("text beside nested blocks is translated as its own run", (t) => {
  installDom(t, { html: "<main><ul><li>Parent item<ul><li>Child item</li></ul></li></ul><div>Loose text<p>Inner paragraph</p>trailing words</div></main>" });
  assert.deepEqual(texts(document.querySelector("main")), [
    "Parent item", "Child item", "Loose text", "Inner paragraph", "trailing words",
  ]);
});

test("inline wrappers around blocks are walked, not skipped", (t) => {
  installDom(t, { html: '<main><a href="/post"><h3>Card title</h3><p>Card summary</p></a></main>' });
  assert.deepEqual(texts(document.querySelector("main")), ["Card title", "Card summary"]);
});

test("main-content scope skips page chrome, controls, and diagrams", (t) => {
  installDom(t, { html: `
    <header><p>Site header</p></header>
    <main>
      <nav><p>Menu link</p></nav>
      <p>Body text <button>Copy</button> continues</p>
      <div class="aquascope"><p>Diagram label</p></div>
      <article><header><p>Article byline</p></header></article>
    </main>` });
  const main = document.querySelector("main");
  assert.deepEqual(texts(main), ["Body text continues", "Article byline"]);
  assert.ok(texts(document.body, "all").includes("Site header"));
});

test("notranslate content is excluded from blocks and from inline text", (t) => {
  installDom(t, { html: '<main><p class="notranslate">Keep me</p><h2><a class="notranslate" href="#a">#</a>Section name</h2><p translate="no">Also kept</p></main>' });
  assert.deepEqual(texts(document.querySelector("main")), ["Section name"]);
});

test("already-collected blocks are not returned again", (t) => {
  installDom(t, { html: "<main><ul><li>Parent<ul><li>Child</li></ul></li></ul></main>" });
  const main = document.querySelector("main");
  const seen = new WeakSet();
  const first = collectBlocks(main, "main", seen);
  first.forEach((candidate) => seen.add(candidateKey(candidate)));
  assert.equal(first.length, 2);
  assert.deepEqual(collectBlocks(main, "main", seen), []);

  main.querySelector("ul").insertAdjacentHTML("beforeend", "<li>New item</li>");
  assert.deepEqual(collectBlocks(main, "main", seen).map((candidate) => candidate.el.textContent), ["New item"]);
});

test("translation lines are not mistaken for page content", (t) => {
  installDom(t, { html: '<main><p>Hello world<span class="bt-t">你好世界</span></p></main>' });
  const [block] = collectBlocks(document.querySelector("main"), "main", new WeakSet());
  assert.equal(extractBlock(block, "main", "zh-Hans").text, "Hello world");
});


test("the content root prefers the largest rendered main landmark", (t) => {
  installDom(t, { html: "<main><p>Short</p></main><div role='main'><p>A much longer body of text</p></div>" });
  assert.equal(contentRoot("main").getAttribute("role"), "main");
  assert.equal(contentRoot("all"), document.body);
});

test("text already in the target's script is not sent", () => {
  assert.equal(needsTranslation("这是中文", "zh-Hans"), false);
  assert.equal(needsTranslation("使用 React 构建", "zh-Hans"), true, "Latin words still need translating");
  assert.equal(needsTranslation("これは日本語です", "zh-Hans"), true, "kana is not Chinese");
  assert.equal(needsTranslation("これは日本語です", "ja"), false);
  assert.equal(needsTranslation("中文段落", "ja"), true);
  assert.equal(needsTranslation("한국어 문장", "ko"), false);
  assert.equal(needsTranslation("Русский текст", "ru"), false);
  assert.equal(needsTranslation("English text", "en"), true);
  assert.equal(needsTranslation("12:30 — 42%", "en"), false, "no letters, nothing to translate");
});

test("rendered translations restore code and math without parsing HTML", (t) => {
  installDom(t);
  const line = document.createElement("span");
  renderRichText(line, "运行 [ZT_KEEP_0] <b>x</b> [ZT_KEEP_1] [ZT_KEEP_9]", [
    { type: "text", value: "npm test" },
    { type: "math", value: { tex: "x^2", displayMode: false } },
  ]);
  assert.match(line.textContent, /^运行 npm test <b>x<\/b> /);
  assert.equal(line.querySelector("b"), null, "translated text is never parsed as HTML");
  assert.ok(line.querySelector(".bt-math .katex"), "math renders with KaTeX");
  assert.match(line.textContent, /\[ZT_KEEP_9\]$/, "unknown tokens stay literal");
});
