import type { TranslationScope } from "../../browser/preferences.ts";
import { PLACEHOLDER, placeholder } from "../placeholders.ts";
import { mathFromElement, splitMath, type RichReplacement } from "./math.ts";

export const TRANSLATION_CLASS = "bt-t";
const SKIP = `script,style,noscript,template,pre,textarea,input,select,svg,math,canvas,iframe,[contenteditable=''],[contenteditable='true'],[translate='no'],.notranslate,.${TRANSLATION_CLASS}`;
// `input` is skipped as a translation target, but it must remain inline so a
// checkbox or radio button does not split the prose beside it into a lost text run.
const INLINE = "a,span,b,i,em,strong,small,sub,sup,mark,abbr,cite,q,u,s,time,kbd,var,label,font,bdi,bdo,img,br,wbr,input,code,samp,del,ins,dfn,math,mjx-container,.MathJax";
const KEEP = "code,kbd,samp";
const MATH = "math,.katex,mjx-container,.MathJax";
const CHROME = "nav,aside,form,dialog,menu,[role='navigation'],[role='banner'],[role='contentinfo'],[role='complementary'],[role='search'],[role='menu'],[role='menubar'],[role='toolbar'],[role='dialog'],[aria-hidden='true']";
const CONTROL = "button,summary,[role='button'],[role='tab'],[role='menuitem'],[role='menuitemcheckbox'],[role='menuitemradio'],[role='option'],[role='switch'],[role='checkbox'],[role='radio'],[role='slider'],[role='spinbutton']";
// Aquascope renders Rust memory diagrams as HTML and renames its mount point after initialization.
const DIAGRAM = ".aquascope-embed,.aquascope";
const MAIN = "main,[role='main']";
const ARTICLE = "article,[role='article']";
const LANDMARK = `${MAIN},${ARTICLE}`;
const MAX_UNIT = 4000;

/**
 * Something to translate: a whole element whose content is all inline, or a
 * run of inline nodes inside a container that also holds blocks, such as the
 * text of `<li>Parent<ul>…</ul></li>`.
 */
export interface BlockCandidate {
  el: Element;
  /** The run's nodes; absent when the whole element is the unit. */
  nodes?: readonly Node[];
}

export interface TranslationBlock extends BlockCandidate {
  text: string;
  replacements: RichReplacement[];
}

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const LATIN_WORD = /[A-Za-z]{3}/;
// Text written in the target's own script, without Latin words mixed in, is
// already readable and would only come back unchanged.
const TARGET_SCRIPT: [RegExp, (text: string) => boolean][] = [
  [/^zh/, text => /\p{Script=Han}/u.test(text) && !KANA.test(text)],
  [/^ja/, text => KANA.test(text)],
  [/^ko/, text => /\p{Script=Hangul}/u.test(text)],
  [/^ru/, text => /\p{Script=Cyrillic}/u.test(text)],
];

export function needsTranslation(text: string, target: string): boolean {
  if (!/\p{L}/u.test(text)) return false;
  const inTargetScript = TARGET_SCRIPT.find(([language]) => language.test(target))?.[1];
  return !(inTargetScript?.(text) && !LATIN_WORD.test(text));
}

export function extractBlock(
  candidate: BlockCandidate,
  scope: TranslationScope,
  target: string,
): TranslationBlock | undefined {
  const replacements: RichReplacement[] = [];
  let text = "";
  const add = (value: RichReplacement) => {
    replacements.push(value);
    text += placeholder(replacements.length - 1);
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      for (const part of splitMath(node.nodeValue ?? "")) {
        if (part.type === "text") text += part.value;
        else add({ type: "math", value: part.value });
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const e = node as Element;
    if (e.matches(`.${TRANSLATION_CLASS},script,style,noscript,svg,[translate='no'],.notranslate`) || isSkippedInScope(e, scope)) return;
    if (e.tagName === "BR") {
      text += " ";
      return;
    }
    if (e.matches(KEEP)) {
      add({ type: "text", value: e.textContent ?? "" });
      return;
    }
    const math = mathFromElement(e);
    if (math) {
      add({ type: "math", value: math });
      return;
    }
    if (e.matches(MATH)) return;
    e.childNodes.forEach(walk);
  };
  (candidate.nodes ?? [...candidate.el.childNodes]).forEach(walk);
  text = text.replace(/\s+/g, " ").trim();
  const plain = text.replace(PLACEHOLDER, "");
  if (!plain || text.length > MAX_UNIT || !needsTranslation(plain, target)) return undefined;
  return { ...candidate, text, replacements };
}

function isChrome(el: Element): boolean {
  if (el.matches(CHROME)) return true;
  // Keep article headers/footers, but skip site-level header/footer landmarks.
  return el.matches("header,footer") && !el.closest(LANDMARK);
}

function isSkippedInScope(el: Element, scope: TranslationScope): boolean {
  return scope === "main" && (isChrome(el) || el.matches(`${CONTROL},${DIAGRAM}`));
}

function isInlineElement(el: Element, scope: TranslationScope): boolean {
  // Treat controls as inline boundaries in main-content mode so surrounding prose
  // is still translated while the control itself is skipped.
  return el.matches(INLINE) || (scope === "main" && el.matches(CONTROL));
}

function textLength(el: Element): number {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim().length;
}

function isRendered(el: Element): boolean {
  return el.getClientRects().length > 0;
}

function largest(candidates: Element[]): Element | undefined {
  const rendered = candidates.filter(isRendered);
  // Measuring text reads the whole subtree; skip it when there is no choice to make.
  if (rendered.length <= 1) return rendered[0];
  let best: Element | undefined;
  let bestLength = 0;
  for (const candidate of rendered) {
    const length = textLength(candidate);
    if (length > bestLength) {
      best = candidate;
      bestLength = length;
    }
  }
  return best;
}

export function contentRoot(scope: TranslationScope): Element {
  if (scope === "all") return document.body;
  const main = largest([...document.querySelectorAll(MAIN)]);
  if (main) return main;
  const [article, ...others] = document.querySelectorAll(ARTICLE);
  return article && !others.length && isRendered(article) && textLength(article) > 0
    ? article
    : document.body;
}

const hasText = (node: Node) => /\S/.test(node.textContent ?? "");

/**
 * Find the translation candidates under `root`. `seen` holds elements and run
 * heads that were already collected, so repeated scans only return new content.
 */
export function collectBlocks(root: Element, scope: TranslationScope, seen: WeakSet<Node>): BlockCandidate[] {
  // `hasBlock` is asked for every element on the way down and again for each
  // of its descendants; memoize it so a scan stays linear in the DOM size.
  const memo = new Map<Element, boolean>();
  const hasBlock = (el: Element): boolean => {
    let result = memo.get(el);
    if (result === undefined) {
      result = [...el.children].some(child =>
        !child.matches(MATH) && !child.classList.contains(TRANSLATION_CLASS)
        && (!isInlineElement(child, scope) || hasBlock(child)));
      memo.set(el, result);
    }
    return result;
  };
  const isUnit = (el: Element) => !el.querySelector(`:scope > .${TRANSLATION_CLASS}`) && !hasBlock(el);

  const blocks: BlockCandidate[] = [];
  const visit = (element: Element) => {
    if (element.matches(SKIP) || isSkippedInScope(element, scope) || seen.has(element)) return;
    // Inline content is handled by its block parent, unless it wraps blocks
    // itself, as in a card link `<a><h3>…</h3><p>…</p></a>`.
    if (isInlineElement(element, scope) && element !== document.body && !hasBlock(element)) return;
    if (isUnit(element)) {
      blocks.push({ el: element });
      return;
    }

    // A container: collect the inline runs between its block children.
    let run: Node[] = [];
    const closeRun = () => {
      const [head] = run;
      if (head && !seen.has(head) && run.some(hasText)) blocks.push({ el: element, nodes: run });
      run = [];
    };
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        run.push(node);
      } else if (node instanceof Element) {
        if (node.classList.contains(TRANSLATION_CLASS)) continue;
        if (isInlineElement(node, scope) && !hasBlock(node)) {
          run.push(node);
        } else {
          closeRun();
          visit(node);
        }
      }
    }
    closeRun();
  };
  visit(root);
  return blocks;
}

/** The node that marks a candidate as collected in the `seen` set. */
export function candidateKey(candidate: BlockCandidate): Node {
  return candidate.nodes?.[0] ?? candidate.el;
}
