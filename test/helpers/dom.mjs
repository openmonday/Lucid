import { Window } from "happy-dom";

const GLOBALS = [
  "window", "document", "Node", "Element", "HTMLElement", "Text", "DocumentFragment",
  "MutationObserver", "IntersectionObserver", "getComputedStyle", "location", "navigator",
  "DOMParser", "NodeFilter", "HTMLAnchorElement", "HTMLHeadingElement", "SVGElement",
];

/**
 * Install a happy-dom window as the global DOM for one test, restoring the
 * previous globals afterwards. Returns the window.
 */
export function installDom(t, { html = "", url = "https://example.test/" } = {}) {
  const window = new Window({ url });
  window.document.write(`<!doctype html><html><head></head><body>${html}</body></html>`);
  const saved = new Map();
  for (const name of GLOBALS) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
  }
  t.after(async () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    await window.happyDOM.close();
  });
  return window;
}
