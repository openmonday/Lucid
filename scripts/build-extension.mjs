import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { context } from "esbuild";
import { toFirefoxManifest } from "./build-manifest.mjs";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));

const targets = {
  chrome: { outdir: "dist", target: "chrome120" },
  firefox: { outdir: "dist-firefox", target: "firefox142" },
};

// Content scripts share one isolated world per extension. Build them as IIFEs
// so their top-level declarations cannot overwrite each other's; the extension
// pages and background script stay ESM.
export const bundles = [
  { format: "iife", entries: ["content", "markdown-file", "translator"] },
  { format: "esm", entries: ["background", "viewer", "options", "popup"] },
];
export const bundleFiles = bundles.flatMap(({ entries }) => entries.map((name) => `${name}.js`));

function copyStatic(browser, output) {
  const staticDir = join(projectRoot, "static");
  const katex = join(projectRoot, "node_modules", "katex", "dist");
  const katexOutput = join(output, "vendor", "katex");
  cpSync(staticDir, output, { recursive: true });
  mkdirSync(katexOutput, { recursive: true });
  cpSync(join(katex, "katex.min.css"), join(katexOutput, "katex.min.css"));
  cpSync(join(katex, "fonts"), join(katexOutput, "fonts"), { recursive: true });
  if (browser === "firefox") {
    const manifest = JSON.parse(readFileSync(join(staticDir, "manifest.json"), "utf8"));
    writeFileSync(join(output, "manifest.json"), `${JSON.stringify(toFirefoxManifest(manifest), null, 2)}\n`);
  }
}

/**
 * Assemble a browser target, optionally into another directory.
 * `dev` skips minification and adds inline source maps; `watch` keeps
 * rebuilding the bundles until the process exits.
 */
export async function buildExtension(browser, { outdir, dev = false, watch = false } = {}) {
  if (!Object.hasOwn(targets, browser)) throw new Error(`Unknown extension target: ${browser}`);
  const config = targets[browser];
  const output = resolve(projectRoot, outdir ?? config.outdir);

  rmSync(output, { recursive: true, force: true });
  copyStatic(browser, output);

  const contexts = await Promise.all(bundles.map(({ format, entries }) => context({
    absWorkingDir: projectRoot,
    entryPoints: Object.fromEntries(entries.map((name) => [name, `src/entrypoints/${name}.ts`])),
    outdir: output,
    bundle: true,
    format,
    target: config.target,
    minify: !dev,
    sourcemap: dev ? "inline" : false,
    legalComments: "none", // Covered by static/THIRD-PARTY-NOTICES.txt.
    logLevel: watch ? "info" : "warning",
  })));

  if (watch) {
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log(`Watching ${browser} → ${output} (static/ is copied at start; restart to pick up changes)`);
    return output;
  }
  try {
    await Promise.all(contexts.map((ctx) => ctx.rebuild()));
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
  }
  return output;
}
