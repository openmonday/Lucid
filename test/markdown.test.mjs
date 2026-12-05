import assert from "node:assert/strict";
import test from "node:test";
import MarkdownIt from "markdown-it";
import { tasklist } from "@mdit/plugin-tasklist";
import { alert } from "@mdit/plugin-alert";
import { footnote } from "@mdit/plugin-footnote";

// The full renderer (sanitizing, heading anchors, code blocks) runs against
// real Chromium in test/e2e; happy-dom's DOM is not faithful enough for
// DOMPurify. These tests pin the Markdown syntax the plugins must accept.
const md = new MarkdownIt({ html: true }).use(tasklist, { disabled: true }).use(alert, { deep: true }).use(footnote);

test("GitHub task lists render disabled checkboxes", () => {
  const html = md.render("- [x] done\n- [ ] todo\n");
  assert.equal(html.match(/type="checkbox"/g)?.length, 2);
  assert.match(html, /checked="checked" disabled="disabled">done/);
});

test("GitHub alerts are recognized case-insensitively", () => {
  assert.match(md.render("> [!WARNING]\n> Careful\n"), /class="markdown-alert markdown-alert-warning"/);
  assert.match(md.render("> [!note]\n> Hi\n"), /markdown-alert-note/);
});

test("footnotes link both ways", () => {
  const html = md.render("Text[^1]\n\n[^1]: The note.\n");
  assert.match(html, /href="#footnote1"/);
  assert.match(html, /class="footnote-backref"/);
});
