#!/usr/bin/env node
import { CommanderError } from "commander";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { commandNameIn, createProgram } from "./cli.js";

const { version } = JSON.parse(
  readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
) as { version: string; };

// createProgram makes commander throw instead of exiting, so a rejected
// command line ends here with its own code: 2, or 0 for --help and
// --version (docs/specs/cli-usage-exit-code.spec.md). Anything else is
// rethrown and ends the process as it always did.
try {
  await (await createProgram(version, commandNameIn(process.argv.slice(2)))).parseAsync();
} catch (err) {
  if (!(err instanceof CommanderError)) throw err;
  process.exitCode = err.exitCode;
}
