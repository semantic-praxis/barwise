/**
 * Test helper for invoking the CLI program and capturing output.
 *
 * Creates a Commander program via createProgram(), overrides stdout
 * and stderr writes, and invokes parseAsync with the given args. The
 * program is built the way the bin entry builds it -- only the command the
 * arguments name, or every command when they name none -- so each command
 * test runs the command as production loads it.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll } from "vitest";
import { commandNameIn, createProgram } from "../../src/cli.js";

// Mirror the bin entry: supply the real version so `--version` tests see
// it (createProgram itself no longer reads package.json).
const { version } = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"),
) as { version: string; };

/**
 * Load the `prompt` command in a `beforeAll`, so no test pays for it. The
 * first call into it imports the command and its dependencies (promptlab,
 * llm) through vitest's transform: the first test of prompt.test.ts took
 * about 4.2s alone under coverage, and 35-38s in the pre-push coverage gate,
 * which runs every package's suite at once on a 4-core machine. That
 * exceeded the 30s test default on four pushes of
 * semantic-praxis/barwise#689. In the hook the load gets its own limit and
 * the tests keep the default, so a hung test still fails in 30s; with the
 * hook that first test takes about 1.2s alone. Only the import is warmed:
 * work an action does on each call, such as loading the eval suite, stays
 * in the test. Every test file that runs `prompt` calls this once, at top
 * level (tests/promptWarmup.test.ts checks).
 *
 * What the import costs, measured on 2026-12-11 (barwise-xlw): vitest runs
 * the workspace packages' `dist` through its own module runner, since the
 * packages are links outside node_modules, so a file's first import of
 * core, llm and promptlab took about 0.6s here against about 0.15s for Node
 * alone (about 1.0s at #689's commit). Coverage made no difference, since
 * it instruments only this package's src. Two other suites running beside
 * it tripled the cost, and the pre-push gate runs every package's suite at
 * once on four cores: that oversubscription, not the work, was the 8x.
 * Marking those dists external halved the import but left the whole suite
 * no faster, so the warm-up stays the fix.
 */
export function warmPromptCommand(): void {
  beforeAll(async () => {
    // createProgram rather than runCli: runCli turns any throw into exit 1,
    // so a failed import would reach here without its message.
    const program = await createProgram(version, "prompt");
    if (!program.commands.some((c) => c.name() === "prompt")) {
      throw new Error('createProgram(version, "prompt") registered no prompt command.');
    }
  }, 120_000);
}

export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/**
 * Run the CLI with the given arguments and capture output.
 *
 * @param args - CLI arguments (without "node" and script name)
 */
export async function runCli(args: string[]): Promise<RunResult> {
  let stdout = "";
  let stderr = "";

  // Save originals.
  const originalStdoutWrite = process.stdout.write;
  const originalStderrWrite = process.stderr.write;
  const originalExitCode = process.exitCode;

  // Reset exit code.
  process.exitCode = 0;

  // Intercept writes.
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    return true;
  }) as typeof process.stdout.write;

  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    return true;
  }) as typeof process.stderr.write;

  try {
    // createProgram installs the exit override on every command, so commander
    // throws here instead of exiting, with the code the binary exits with
    // (docs/specs/cli-usage-exit-code.spec.md). This used to add its own
    // override to the root only, which reached no subcommand: a subcommand's
    // rejected command line called process.exit, and read below as 1.
    const program = await createProgram(version, commandNameIn(args));
    await program.parseAsync(["node", "barwise", ...args]);
  } catch (err) {
    // A thrown CommanderError carries its exit code, 0 for help and
    // version; anything else is 1. Help and version used to be read as 0
    // by their codes, which would hide an override that sent them to 2.
    const exitErr = err as { exitCode?: number; };
    if (exitErr.exitCode !== undefined) {
      process.exitCode = exitErr.exitCode;
    } else {
      process.exitCode = 1;
    }
  } finally {
    // Restore originals.
    process.stdout.write = originalStdoutWrite;
    process.stderr.write = originalStderrWrite;
  }

  const exitCode = process.exitCode ?? 0;
  process.exitCode = originalExitCode;

  return { stdout, stderr, exitCode };
}
