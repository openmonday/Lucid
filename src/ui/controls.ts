import {
  loadPreferences,
  onPreferencesChanged,
  parsePreference,
  savePreferences,
  type Choice,
  type PreferenceKey,
  type Preferences,
} from "../browser/preferences.ts";

type KeysOf<T> = { [K in PreferenceKey]: Preferences[K] extends T ? K : never }[PreferenceKey];
export type StringKey = KeysOf<string>;
export type BooleanKey = KeysOf<boolean>;

type Listener = (values: Readonly<Preferences>, changed: readonly PreferenceKey[]) => void;

/**
 * Live view of the stored preferences for an extension page. Controls bound
 * to it stay in sync with changes made anywhere else (popup, options page,
 * another device), and every write goes through the shared validation.
 */
export interface PreferenceStore {
  readonly values: Readonly<Preferences>;
  set<K extends PreferenceKey>(key: K, value: unknown): Promise<void>;
  subscribe(listener: Listener): void;
}

export async function createPreferenceStore(onSaved?: (error?: unknown) => void): Promise<PreferenceStore> {
  const values: Preferences = await loadPreferences();
  const listeners: Listener[] = [];
  const notify = (changed: PreferenceKey[]) => listeners.forEach(listener => listener(values, changed));

  onPreferencesChanged(changes => {
    Object.assign(values, changes);
    notify(Object.keys(changes) as PreferenceKey[]);
  });

  return {
    values,
    async set(key, value) {
      const parsed = parsePreference(key, value);
      values[key] = parsed;
      notify([key]);
      try {
        await savePreferences({ [key]: parsed });
        onSaved?.();
      } catch (error) {
        onSaved?.(error);
      }
    },
    subscribe(listener) {
      listeners.push(listener);
      listener(values, Object.keys(values) as PreferenceKey[]);
    },
  };
}

/** A group of `[data-value]` buttons acting as a single-choice segmented control. */
export function bindSegmented(store: PreferenceStore, group: HTMLElement, key: StringKey): void {
  const buttons = [...group.querySelectorAll<HTMLButtonElement>("button[data-value]")];
  group.setAttribute("role", "group");
  for (const button of buttons) {
    button.type = "button";
    button.addEventListener("click", () => void store.set(key, button.dataset.value));
  }
  store.subscribe(values => {
    for (const button of buttons) {
      const selected = button.dataset.value === values[key];
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  });
}

export function bindSwitch(store: PreferenceStore, button: HTMLButtonElement, key: BooleanKey): void {
  button.type = "button";
  button.setAttribute("role", "switch");
  button.addEventListener("click", () => void store.set(key, !store.values[key]));
  store.subscribe(values => button.setAttribute("aria-checked", String(values[key])));
}

export function bindSelect<K extends StringKey>(
  store: PreferenceStore,
  select: HTMLSelectElement,
  key: K,
  choices: Choice<Preferences[K]>,
): void {
  select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  select.addEventListener("change", () => void store.set(key, select.value));
  store.subscribe(values => {
    select.value = values[key];
  });
}

/** Text setting saved when the field is committed; invalid input is not saved. */
export function bindText(store: PreferenceStore, input: HTMLInputElement, key: StringKey): void {
  input.addEventListener("change", () => {
    if (input.checkValidity()) void store.set(key, input.value);
  });
  store.subscribe((values, changed) => {
    if (changed.includes(key) && document.activeElement !== input) input.value = values[key];
  });
}

/** Build `[data-value]` tiles for a choice list; bind them with `bindSegmented`. */
export function buildTiles<T extends string>(
  container: HTMLElement,
  choices: Choice<T>,
  preview: (value: T) => HTMLElement,
): void {
  container.replaceChildren(...choices.map(([value, label]) => {
    const tile = document.createElement("button");
    tile.className = "tile";
    tile.dataset.value = value;
    const name = document.createElement("span");
    name.className = "tile-name";
    name.textContent = label;
    tile.append(preview(value), name);
    return tile;
  }));
}

/** The display label of the stored value, for summaries such as "Style · Marker". */
export function choiceLabel<T extends string>(choices: Choice<T>, value: T): string {
  return choices.find(([code]) => code === value)?.[1] ?? value;
}

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found as T;
}

export const isFirefox = typeof navigator !== "undefined" && navigator.userAgent.includes("Firefox");
