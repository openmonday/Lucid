import { parseArgs } from "node:util";
import { buildExtension } from "./build-extension.mjs";
import { packageFirefox } from "./package-firefox.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dev: { type: "boolean", default: false },
    watch: { type: "boolean", default: false },
  },
});
const [command] = positionals;
const dev = values.dev || values.watch;

switch (command) {
  case "chrome":
  case "firefox":
    {
      const output = await buildExtension(command, { dev, watch: values.watch });
      if (!values.watch) console.log(`Built ${output}`);
    }
    break;
  case "package-firefox":
    await packageFirefox();
    break;
  default:
    console.error("Usage: node scripts/build.mjs <chrome | firefox | package-firefox> [--dev] [--watch]");
    process.exitCode = 1;
}
