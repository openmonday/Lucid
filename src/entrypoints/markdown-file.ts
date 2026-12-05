import { renderMarkdown, scrollToFragment } from "../markdown/render.ts";
import { installViewerTheme } from "../markdown/viewer-theme.ts";

// Local `.md` files are opened by the browser as plain text. Render the
// Markdown in place so relative links and images keep resolving against the
// file's own URL. An extension-page iframe cannot be used: Firefox never lets
// an extension-origin document load file:// subresources, so figures such as
// `figures/hash-buckets.svg` would stay blank there.
//
// The manifest injects this script, and viewer.css with it, only into
// Markdown paths, so nothing is fetched at runtime. The pattern below is a
// second check for browsers that apply `include_globs` loosely.
const MARKDOWN_FILE = /\.(md|markdown|mdown|mkd)$/i;
const root = document.documentElement;

function fileTitle(): string {
  const name = location.pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(name) || "Markdown";
  } catch {
    return name || "Markdown";
  }
}

async function mount() {
  try {
    const { body } = document;
    if (!body) return;
    const article = document.createElement("article");
    article.id = "content";
    article.className = "markdown-body";
    renderMarkdown(article, body.textContent ?? "");
    document.title = fileTitle();
    body.replaceChildren(article);
    scrollToFragment();
    await installViewerTheme();
  } catch (error) {
    // Leave the raw file visible if rendering fails.
    console.error("Lucid: could not render Markdown", error);
  } finally {
    delete root.dataset.lucidPending;
  }
}

if (location.protocol === "file:" && MARKDOWN_FILE.test(location.pathname)) {
  // viewer.css hides the page while this attribute is set, so the raw text
  // never paints; rendering replaces it below.
  root.dataset.lucidPending = "";
  // The rendered article carries the viewer's own light/dark palette, so keep
  // Dark Reader from theming it a second time.
  root.dataset.lucidMarkdown = "";

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void mount(), { once: true });
  } else {
    void mount();
  }
}
