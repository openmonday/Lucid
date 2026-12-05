import { installDarkMode } from "../dark-mode/index.ts";

// Runs on every page, so it carries only dark mode. The translator is injected
// on demand by the background script (see src/browser/tab-translator.ts).
installDarkMode();
