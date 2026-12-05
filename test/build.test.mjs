import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bundles, buildExtension } from "../scripts/build-extension.mjs";
import { verifyBuild, verifyFirefoxBuild } from "../scripts/package-firefox.mjs";

const chromeManifest = JSON.parse(readFileSync(new URL("../static/manifest.json", import.meta.url), "utf8"));

function checkBundles(dist) {
  for (const { format, entries } of bundles) {
    for (const name of entries) {
      const source = readFileSync(join(dist, `${name}.js`), "utf8");
      assert.ok(source.trim(), `${name}.js should not be empty`);
      const isIife = /^(["']use strict["'];)?\(\(\)=>\{/.test(source.trimStart());
      assert.equal(isIife, format === "iife", `${name}.js should be ${format}`);
      assert.doesNotMatch(source, /^\s*(import|export)\s/m, `${name}.js should be self-contained`);
    }
  }
}

test("builds Chrome and Firefox artifacts outside the project directory", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "lucid-build-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const chrome = join(temp, "chrome");
  const firefox = join(temp, "firefox");
  const cwd = process.cwd();
  process.chdir(temp);
  try {
    await buildExtension("chrome", { outdir: chrome });
    await buildExtension("firefox", { outdir: firefox });
  } finally {
    process.chdir(cwd);
  }

  assert.deepEqual(JSON.parse(readFileSync(join(chrome, "manifest.json"), "utf8")), chromeManifest);
  verifyBuild(chrome);
  checkBundles(chrome);
  checkBundles(firefox);

  const manifest = verifyFirefoxBuild(firefox);
  assert.deepEqual(manifest.background, { scripts: ["background.js"], type: "module" });
  assert.deepEqual(manifest.options_ui, { page: "options.html", open_in_tab: false });
  assert.equal(manifest.minimum_chrome_version, undefined);
  assert.equal(manifest.options_page, undefined);
  // Injecting the translator into local files needs a file: host permission
  // in both browsers; Firefox also hides its "Access local files" opt-in without it.
  assert.ok(chromeManifest.host_permissions.includes("file:///*"));
  assert.ok(manifest.host_permissions.includes("file:///*"));
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions, {
    required: ["websiteContent"],
  });
  assert.deepEqual(manifest.content_scripts, chromeManifest.content_scripts);

  await t.test("the always-on content script stays small", () => {
    const content = readFileSync(join(chrome, "content.js"), "utf8");
    assert.doesNotMatch(content, /katex/i, "KaTeX belongs to the on-demand translator");
    assert.ok(content.length < 200_000, `content.js is ${content.length} bytes`);
  });

  await t.test("Markdown rendering only runs on Markdown files", () => {
    const [, markdown] = chromeManifest.content_scripts;
    assert.deepEqual(markdown.js, ["markdown-file.js"]);
    // Path patterns in `matches`: Chromium ignores include_globs on file:// URLs.
    assert.ok(markdown.matches.includes("file:///*.md"));
    assert.ok(markdown.matches.every((pattern) => /^file:\/\/\/\*\.\w+$/.test(pattern)));
    assert.ok(markdown.css.includes("viewer.css"));
  });

  await t.test("the Firefox verifier rejects invalid manifest settings", () => {
    const path = join(firefox, "manifest.json");
    writeFileSync(path, JSON.stringify({ ...manifest, background: {} }));
    assert.throws(() => verifyFirefoxBuild(firefox), /background\.scripts/);
    writeFileSync(path, JSON.stringify({ ...manifest, browser_specific_settings: {} }));
    assert.throws(() => verifyFirefoxBuild(firefox), /data_collection_permissions/);
    writeFileSync(path, JSON.stringify({ ...manifest, permissions: ["storage"] }));
    assert.throws(() => verifyFirefoxBuild(firefox), /scripting/);
    writeFileSync(path, JSON.stringify(manifest));
  });

  await t.test("the verifier rejects missing assets", () => {
    for (const file of ["markdown-file.js", "translator.js", "translator.css", "icons/128.png", "rules.json", "popup.html"]) {
      const path = join(firefox, file);
      const contents = readFileSync(path);
      rmSync(path);
      assert.throws(() => verifyFirefoxBuild(firefox), { message: `Build is missing ${file}` });
      writeFileSync(path, contents);
    }
    rmSync(join(firefox, "vendor/katex/fonts"), { recursive: true });
    assert.throws(() => verifyFirefoxBuild(firefox), { message: "Build is missing vendor/katex/fonts/*" });
  });
});
