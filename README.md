# Lucid

A browser extension that makes web pages easier to read: bilingual translation, automatic dark mode, and a Markdown viewer. Works on web pages, local HTML files, and local Markdown files.

## Features

- **Bilingual translation** — press **Alt+A** to toggle translation lines on the current page. Translation runs as you scroll, only sends visible blocks, and skips text already in the target language. A failed line can be clicked to retry.
- **Translation engines** — Microsoft Translator by default, or an OpenAI-compatible LLM (configured on the options page), with automatic fallback to Microsoft.
- **Dark mode** — darkens any page to follow your system preference. Pages that already have a dark theme are left alone.
- **Markdown viewer** — drag and drop `.md` files; supports YAML frontmatter, syntax-highlighted code, LaTeX math (KaTeX), GitHub task lists, alerts, footnotes, sanitized inline HTML, and linkable heading anchors.
- **Local files** — works on local `.html` and `.md` files, with extra browser setup (see below).
- **Styles** — nine translation styles (Rule, Quiet, Card, Claude, Ink, Marker, Wavy, Aurora, and Reveal, which blurs translations until you hover the paragraph) and seven Markdown viewer themes (Plain, Claude, Book, Nord, Swiss, Terminal, Aurora). Every style follows the system's light or dark mode and is previewed live in the popup and settings.

## Installation

### Chrome / Edge

1. Run `npm install && npm run build`
2. Open `chrome://extensions` and enable **Developer mode**
3. Click **Load unpacked** and select the `dist` folder
4. For local files, click **Details** on Lucid and enable **Allow access to file URLs**

To change the keyboard shortcut, visit `chrome://extensions/shortcuts`.

### Firefox / Zen

Requires Firefox 142 or newer.

1. Run `npm install && npm run build:firefox`
2. Open `about:debugging#/runtime/this-firefox` (`about:debugging` in Zen)
3. Click **Load Temporary Add-on** and select `dist-firefox/manifest.json`
4. For local files, open `about:addons` → **Lucid** → **Permissions** and enable **Access local files on your computer**. Reopen any Markdown tab afterward.

For permanent installation and signing, see [INSTALL-FIREFOX.md](INSTALL-FIREFOX.md).

## Development

- `npm run build` / `npm run build:firefox` — minified production build into `dist/` or `dist-firefox/`
- `npm run dev` / `npm run dev:firefox` — unminified build with inline source maps that rebuilds on change (reload the extension afterwards; restart to pick up `static/` changes)
- `npm run package:firefox` — build, verify, and package `lucid.xpi`
- `npm run check` — TypeScript check plus unit tests (requires Node 22.18 or newer)

### Architecture

Only dark mode runs on every page. The translator, which bundles KaTeX, is injected into a tab with `chrome.scripting` the first time translation is turned on, together with its stylesheet (`insertCSS` is not subject to page CSP). The Markdown renderer runs only on local Markdown files, and the extension's own viewer page bundles both.

```text
src/
  entrypoints/          Background, content script, on-demand translator, popup, options, viewer
  browser/              Typed messages, validated preferences, and tab translator control
  ui/                   Preference-bound controls shared by the popup and options page
  translation/page/     DOM block extraction and bilingual line rendering
  translation/engines/  Provider registry, engine settings, and the LRU translation cache
  dark-mode/            Dark Reader integration and native theme detection
  markdown/             Rendering, frontmatter, and the viewer palette
scripts/                Browser builds, icon generation, and Firefox packaging
static/                 Base manifest, extension pages, styles, and icons
test/                   Node unit tests (happy-dom for DOM extraction)
```

Every stored setting is declared once in `src/browser/preferences.ts` with its default and allowed values; reads are validated there, so an unknown stored value falls back to the default. Background requests and their responses are typed together in `src/browser/messages.ts`.

Both builds use `static/manifest.json`; the build derives Firefox's variant. To regenerate the checked-in icons from `assets/icon.svg`, run `npm run build:icons`.

## Translation Engines

- **Microsoft Translator** (default, free) uses the same endpoint as the public Bing translator page.
- **Custom LLM** uses any OpenAI-compatible API. Enter the base URL, model, and API key in the options page. The key is stored in `chrome.storage.local`, not in sync storage.

Translations are cached locally (least recently used first out, within a size budget that fits browser storage) and can be cleared on the options page. **Test connection** on the options page always calls the selected engine directly, without the cache or the Microsoft fallback, so it reports the engine's real status. Nothing is sent to an LLM endpoint unless you select an LLM engine.

## Troubleshooting

- **Local files are not translated or rendered (Chrome)** — enable **Allow access to file URLs** in `chrome://extensions` → Lucid → Details, then reload the page.
- **Markdown shows as raw text or without images (Firefox/Zen)** — enable **Access local files on your computer** in `about:addons` → Lucid → Permissions, then reopen the tab.
- **Firefox refuses a permanent install** — stable Firefox and Zen require a signed XPI. See [INSTALL-FIREFOX.md](INSTALL-FIREFOX.md).
- **Translation lines do not appear** — open the popup: it explains pages Lucid cannot run on (browser pages, extension stores, or local files without file access). Otherwise check the service worker console and confirm access to `bing.com`.

## License

See the LICENSE file.
