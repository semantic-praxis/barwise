/**
 * A reader that closes the pipe early ends the CLI quietly, with the exit
 * code the command set (barwise-y6d).
 *
 * The end-to-end cases run `dist/index.js` in a child whose output pipes
 * the parent closes before the child has booted, so the child's first
 * write fails with EPIPE every time; a `| head` reader would only race
 * the writes. Like bootRegistration.test.ts, the child reads `dist`: a
 * bare `npx vitest run` after a source edit tests a stale build.
 *
 * Each command below sets an exit code an uncaught exception cannot
 * (0, and 2), so the code alone tells a quiet end from a crash, even
 * where the child's stderr is the closed pipe and cannot be read.
 */
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { endOnClosedPipe } from "../src/closedPipe.js";

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(PKG, "dist/index.js");
const CLOSED_PIPE_JS = resolve(PKG, "dist/closedPipe.js");
const MODELS = resolve(PKG, "../../examples/models");

interface Ended {
  code: number | null;
  stderr: string;
}

/** Runs the CLI with stdout closed, and stderr closed too when `both`. */
function runClosed(args: string[], both = false): Promise<Ended> {
  return runNodeClosed([BIN, ...args], both);
}

function runNodeClosed(nodeArgs: string[], both = false): Promise<Ended> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, nodeArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.destroy();
    if (both) child.stderr.destroy();
    let stderr = "";
    if (!both) child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", fail);
    child.on("close", (code) => done({ code, stderr }));
  });
}

/** A stream, and how many times the listener ended the process. */
function watched(): { stream: EventEmitter; ended: () => number; } {
  const stream = new EventEmitter();
  let ends = 0;
  endOnClosedPipe(stream, () => void ends++);
  return { stream, ended: () => ends };
}

const failure = (code: string) => Object.assign(new Error(`write ${code}`), { code });

describe("endOnClosedPipe", () => {
  it("ends the process on EPIPE, and on EOF (a closed pipe on Windows)", () => {
    for (const code of ["EPIPE", "EOF"]) {
      const { stream, ended } = watched();
      expect(() => stream.emit("error", failure(code))).not.toThrow();
      expect(ended(), code).toBe(1);
    }
  });

  it("rethrows any other stream error, and does not end the process", () => {
    const { stream, ended } = watched();
    const other = failure("EIO");
    expect(() => stream.emit("error", other)).toThrow(other);
    expect(ended()).toBe(0);
  });
});

/** What a crash leaves on stderr: the error code, or a stack frame. */
const CRASH = /EPIPE|\n\s+at /;

describe("a closed output pipe", () => {
  it("has a built CLI to run", () => {
    for (const file of [BIN, CLOSED_PIPE_JS]) {
      expect(existsSync(file), `built entry missing: ${file}`).toBe(true);
    }
  });

  it("ends a command that succeeded with 0 and no stack trace", async () => {
    const { code, stderr } = await runClosed([
      "diff",
      resolve(MODELS, "learning-design.orm.yaml"),
      resolve(MODELS, "order-handover.orm.yaml"),
    ]);
    expect(stderr).not.toMatch(CRASH);
    expect(code).toBe(0);
  });

  it("keeps the exit code of a command that failed, for pipefail", async () => {
    // migrate reports an unreadable file on stdout and exits 2.
    const { code, stderr } = await runClosed(["migrate", resolve(PKG, "no-such-file.orm.yaml")]);
    expect(stderr).not.toMatch(CRASH);
    expect(code).toBe(2);
  });

  it("covers stderr too, as `2>&1 | head` closes both", async () => {
    // An unknown --format is reported on stderr, with exit 2.
    const { code } = await runClosed(["migrate", "--format", "bogus", "x.orm.yaml"], true);
    expect(code).toBe(2);
  });

  it("ends a command that would run on, rather than let it keep working", async () => {
    // Stands in for `import batch` or `prompt eval`, which keep calling a
    // model for as long as they run: work still to come after the failed
    // write would set exit code 3. Ending at the write leaves 0.
    const closedPipe = pathToFileURL(CLOSED_PIPE_JS).href;
    const script = [
      `const { endOnClosedOutputPipes } = await import(${JSON.stringify(closedPipe)});`,
      "endOnClosedOutputPipes();",
      "process.stdout.write('first line\\n');",
      "setTimeout(() => { process.exitCode = 3; }, 1000);",
    ].join("\n");
    const { code, stderr } = await runNodeClosed(["--input-type=module", "-e", script]);
    expect(stderr).not.toMatch(CRASH);
    expect(code).toBe(0);
  });
});
