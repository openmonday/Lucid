import { loadPreferences, onPreferencesChanged, type ViewerTheme } from "../browser/preferences.ts";

/** viewer.css keys every palette off `<html data-bt-viewer>`; "default" needs no attribute. */
export function applyViewerTheme(theme: ViewerTheme, root: HTMLElement = document.documentElement): void {
  if (theme === "default") delete root.dataset.btViewer;
  else root.dataset.btViewer = theme;
}

/** Keep the viewer palette in sync with the stored theme. */
export async function installViewerTheme(): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage) return;
  onPreferencesChanged(changes => {
    if (changes.viewerTheme) applyViewerTheme(changes.viewerTheme);
  });
  const { viewerTheme } = await loadPreferences("viewerTheme");
  applyViewerTheme(viewerTheme);
}
