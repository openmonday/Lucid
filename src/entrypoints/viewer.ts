import type { TranslatorCommand, TranslatorReply } from "../browser/messages.ts";
import { renderMarkdown, scrollToFragment } from "../markdown/render.ts";
import { installViewerTheme } from "../markdown/viewer-theme.ts";
import { createPageTranslator } from "../translation/page/dom-translator.ts";

const content = document.getElementById("content") as HTMLElement;
const drop = document.getElementById("drop") as HTMLElement;
const notice = document.getElementById("notice") as HTMLElement;
const picker = document.getElementById("picker") as HTMLInputElement;
const src = new URLSearchParams(location.search).get("src");
const translator = createPageTranslator();

function fileName(path: string): string {
  const last = path.split("/").pop() || path;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

function show(text: string, name: string, base?: string) {
  document.title = name;
  if (base && !document.querySelector("base")) {
    const element = document.createElement("base");
    element.href = base;
    document.head.append(element);
  }
  renderMarkdown(content, text);
  content.hidden = false;
  drop.hidden = true;
  scrollToFragment();
}

function showReadError(path: string) {
  notice.hidden = false;
  notice.textContent = navigator.userAgent.includes("Firefox")
    ? `Cannot read ${path} directly. Drop the file here or choose it below.`
    : `Cannot read ${path}. Enable "Allow access to file URLs" for this extension on chrome://extensions, or choose the file below.`;
}

async function openFile(file: File) {
  try {
    show(await file.text(), file.name);
  } catch (error) {
    console.error("Lucid: could not read the file", error);
    showReadError(file.name);
  }
}

picker.addEventListener("change", () => {
  const file = picker.files?.[0];
  if (file) void openFile(file);
});
addEventListener("dragover", event => {
  event.preventDefault();
  document.body.classList.add("dragging");
});
addEventListener("dragleave", event => {
  if (!event.relatedTarget) document.body.classList.remove("dragging");
});
addEventListener("drop", event => {
  event.preventDefault();
  document.body.classList.remove("dragging");
  const file = event.dataTransfer?.files[0];
  if (file) void openFile(file);
});

/** Answer the background's translator commands addressed to this tab. */
async function listenForTranslatorCommands() {
  const tabId = (await chrome.tabs.getCurrent())?.id;
  if (tabId === undefined) return;
  chrome.runtime.onMessage.addListener((message: TranslatorCommand | undefined, _sender, sendResponse) => {
    if (message?.type !== "translator" || message.tabId !== tabId) return;
    const reply = async (): Promise<TranslatorReply> => ({
      active: message.action === "toggle" ? await translator.toggle() : translator.active,
    });
    void reply().then(sendResponse);
    return true;
  });
}

async function loadFromQuery() {
  if (!src?.startsWith("file://")) return;
  try {
    const response = await fetch(src);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    show(await response.text(), fileName(src), src);
  } catch {
    showReadError(src);
  }
}

void listenForTranslatorCommands();
void installViewerTheme();
void loadFromQuery();
