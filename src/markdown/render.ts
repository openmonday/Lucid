import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/common";
import { katex as katexPlugin } from "@mdit/plugin-katex";
import { tasklist } from "@mdit/plugin-tasklist";
import { alert } from "@mdit/plugin-alert";
import { footnote } from "@mdit/plugin-footnote";
import DOMPurify from "dompurify";
import GithubSlugger from "github-slugger";
import { splitFrontmatter } from "./frontmatter.ts";
import { createMetadataCard } from "./metadata-card.ts";

const LANGUAGE_NAMES: Record<string, string> = {
  bash: "Shell",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  cs: "C#",
  css: "CSS",
  diff: "Diff",
  dockerfile: "Dockerfile",
  go: "Go",
  html: "HTML",
  ini: "INI",
  java: "Java",
  javascript: "JavaScript",
  js: "JavaScript",
  json: "JSON",
  jsx: "JSX",
  kotlin: "Kotlin",
  md: "Markdown",
  markdown: "Markdown",
  php: "PHP",
  plaintext: "Text",
  py: "Python",
  python: "Python",
  rb: "Ruby",
  ruby: "Ruby",
  rs: "Rust",
  rust: "Rust",
  scss: "SCSS",
  sh: "Shell",
  shell: "Shell",
  sql: "SQL",
  swift: "Swift",
  text: "Text",
  toml: "TOML",
  ts: "TypeScript",
  tsx: "TSX",
  typescript: "TypeScript",
  xml: "XML",
  yaml: "YAML",
  yml: "YAML",
};

const md = new MarkdownIt({
  // README files routinely use HTML for layout (<details>, <img align>). The
  // rendered document is sanitized below, and <style> is dropped so a file
  // cannot restyle the viewer itself.
  html: true,
  linkify: true,
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      } catch {
        // Fall back to markdown-it's escaped plain text.
      }
    }
    return "";
  },
});
md.use(katexPlugin, {
  delimiters: "all",
  mathFence: true,
  throwOnError: false,
  strict: "ignore",
  trust: false,
  output: "htmlAndMathml",
});
md.use(tasklist, { disabled: true });
md.use(alert, { deep: true });
md.use(footnote);
const SANITIZE = {
  USE_PROFILES: { html: true, mathMl: true, svg: true },
  ADD_TAGS: ["semantics", "annotation"],
  ADD_ATTR: ["encoding"],
  FORBID_TAGS: ["style"],
};

function languageName(code: HTMLElement): string {
  const lang = /(?:^|\s)language-(\S+)/.exec(code.className)?.[1]?.toLowerCase();
  if (!lang) return "Text";
  return LANGUAGE_NAMES[lang] ?? lang.replace(/^./, c => c.toUpperCase());
}

async function copyCode(code: HTMLElement, button: HTMLButtonElement) {
  const label = button.dataset.label ?? button.textContent ?? "";
  const text = code.textContent ?? "";
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  button.textContent = "Copied";
  button.classList.add("copied");
  setTimeout(() => {
    button.textContent = label;
    button.classList.remove("copied");
  }, 1600);
}

function enhanceCodeBlocks(root: HTMLElement) {
  root.querySelectorAll<HTMLPreElement>("pre").forEach(pre => {
    const code = pre.querySelector<HTMLElement>("code");
    if (!code) return;
    code.classList.add("hljs");

    const wrapper = document.createElement("div");
    wrapper.className = "code-block";

    // Obsidian-style header: the language label in the top-right corner is the
    // copy control, so there is no separate toolbar row above the code.
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-block-copy notranslate";
    button.dataset.label = languageName(code);
    button.textContent = button.dataset.label;
    button.title = "Copy code";
    button.setAttribute("aria-label", "Copy code to clipboard");
    button.setAttribute("translate", "no");
    button.addEventListener("click", () => void copyCode(code, button));

    pre.replaceWith(wrapper);
    wrapper.append(button, pre);
  });
}

/**
 * Give headings GitHub-compatible ids so in-document links such as a README's
 * table of contents (`[Install](#install)`) work, and add a hover anchor.
 * Done after sanitizing: DOMPurify strips ids that collide with DOM property
 * names (`title`, `images`, ...), which are common heading words.
 */
function addHeadingAnchors(root: HTMLElement) {
  const slugger = new GithubSlugger();
  root.querySelectorAll<HTMLHeadingElement>("h1, h2, h3, h4, h5, h6").forEach(heading => {
    const id = slugger.slug(heading.textContent ?? "");
    if (!id) return;
    heading.id = id;
    const anchor = document.createElement("a");
    anchor.className = "heading-anchor notranslate";
    anchor.href = `#${encodeURIComponent(id)}`;
    anchor.setAttribute("aria-label", `Link to ${heading.textContent?.trim() ?? "section"}`);
    anchor.setAttribute("translate", "no");
    anchor.textContent = "#";
    heading.prepend(anchor);
  });
}

/** Content renders after load, so the browser's own jump to `#fragment` has already been missed. */
export function scrollToFragment(): void {
  const id = decodeFragment(location.hash.slice(1));
  if (id) document.getElementById(id)?.scrollIntoView();
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/** Render Markdown into a container, including metadata, links, and code blocks. */
export function renderMarkdown(container: HTMLElement, text: string): void {
  const { body, metadata } = splitFrontmatter(text);
  container.innerHTML = DOMPurify.sanitize(md.render(body), SANITIZE);
  if (metadata && Object.keys(metadata).length > 0) {
    container.prepend(createMetadataCard(metadata));
  }
  // Test the written href, not the resolved `a.href`: on an http(s) page a
  // relative link or a `#footnote` would otherwise count as external.
  container.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(a => {
    if (/^https?:\/\//i.test(a.getAttribute("href") ?? "")) {
      a.target = "_blank";
      a.rel = "noreferrer";
    }
  });
  addHeadingAnchors(container);
  enhanceCodeBlocks(container);
}
