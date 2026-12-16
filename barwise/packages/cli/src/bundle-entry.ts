/**
 * Bundle entry point for the standalone CLI.
 *
 * esbuild adds the `#!/usr/bin/env node` banner, so this entry omits the
 * shebang that `src/index.ts` carries for the tsc build. The version is
 * injected by esbuild `define` (the bundle has no sibling package.json),
 * so `import.meta` never reaches the CJS bundle.
 */

import { CommanderError } from "commander";
import { commandNameIn, createProgram } from "./cli.js";

// A CJS bundle has no top-level await, hence the promise chain. The catch
// is index.ts's: a rejected command line ends with commander's code, 2
// or 0 (docs/specs/cli-usage-exit-code.spec.md), and anything else is
// rethrown as an unhandled rejection, as before.
void createProgram(
  process.env.BARWISE_CLI_VERSION ?? "0.0.0-dev",
  commandNameIn(process.argv.slice(2)),
)
  .then((program) => program.parseAsync())
  .catch((err: unknown) => {
    if (!(err instanceof CommanderError)) throw err;
    process.exitCode = err.exitCode;
  });
