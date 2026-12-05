import { loadPreferences, onPreferencesChanged, type Theme } from "../browser/preferences.ts";

function applyViewerTheme(theme: Theme) {
  if (theme === "claude") document.documentElement.dataset.btViewer = "claude";
  else delete document.documentElement.dataset.btViewer;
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
