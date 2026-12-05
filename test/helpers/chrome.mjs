import { mock } from "node:test";

/**
 * In-memory `chrome` API for unit tests: enough of storage, runtime, tabs,
 * commands, and scripting for the modules under test, with listeners exposed
 * so tests can drive them.
 */
export function createChrome({ sync = {}, local = {}, tabs = [{ id: 1, url: "https://example.test/" }] } = {}) {
  const listeners = { message: [], command: [], storage: [] };
  const area = (name, data) => ({
    data,
    get: async (keys) => {
      if (keys == null) return { ...data };
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const defaults = typeof keys === "object" && !Array.isArray(keys) ? keys : {};
      return Object.fromEntries(list.flatMap((key) =>
        key in data ? [[key, data[key]]] : key in defaults ? [[key, defaults[key]]] : []));
    },
    set: async (values) => {
      const changes = {};
      for (const [key, value] of Object.entries(values)) {
        changes[key] = { oldValue: data[key], newValue: value };
        data[key] = value;
      }
      for (const listener of listeners.storage) listener(changes, name);
    },
    remove: async (keys) => {
      for (const key of [keys].flat()) delete data[key];
    },
  });

  return {
    listeners,
    runtime: {
      id: "lucid-test",
      getURL: (path) => `chrome-extension://lucid-test/${path}`,
      onMessage: { addListener: (listener) => listeners.message.push(listener) },
      sendMessage: mock.fn(async () => undefined),
    },
    commands: { onCommand: { addListener: (listener) => listeners.command.push(listener) } },
    storage: {
      sync: area("sync", sync),
      local: area("local", local),
      onChanged: {
        addListener: (listener) => listeners.storage.push(listener),
        removeListener: (listener) => listeners.storage.splice(listeners.storage.indexOf(listener), 1),
      },
    },
    tabs: {
      query: async () => tabs,
      create: mock.fn(async () => ({})),
    },
    scripting: {
      insertCSS: mock.fn(async () => {}),
      executeScript: mock.fn(async () => [{ frameId: 0, result: null }]),
    },
    extension: {},
  };
}

let nextImportId = 0;

/** Import a module (relative to the project root) freshly, so its top-level state belongs to this test. */
export function freshImport(path) {
  const url = new URL(`../../${path}`, import.meta.url);
  url.searchParams.set("test", String(nextImportId++));
  return import(url.href);
}
