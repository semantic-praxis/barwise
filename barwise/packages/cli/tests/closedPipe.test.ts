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
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ignoreClosedPipe } from "../src/closedPipe.js";

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(PKG, "dist/index.js");
const MODELS = resolve(PKG, "../../examples/models");

interface Ended {
  code: number | null;
  stderr: string;
}

/** Runs the CLI with stdout closed, and stderr closed too when `both`. */
function runClosed(args: string[], both = false): Promise<Ended> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [BIN, ...args], {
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

describe("ignoreClosedPipe", () => {
  it("swallows EPIPE", () => {
    const stream = new EventEmitter();
    ignoreClosedPipe(stream);
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    expect(() => stream.emit("error", epipe)).not.toThrow();
  });

  it("rethrows any other stream error", () => {
    const stream = new EventEmitter();
    ignoreClosedPipe(stream);
    const other = Object.assign(new Error("write EIO"), { code: "EIO" });
    expect(() => stream.emit("error", other)).toThrow(other);
  });
});

describe("a closed output pipe", () => {
  it("ends a command that succeeded with 0 and no stack trace", async () => {
    const { code, stderr } = await runClosed([
      "diff",
      resolve(MODELS, "learning-design.orm.yaml"),
      resolve(MODELS, "order-handover.orm.yaml"),
    ]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
  });

  it("keeps the exit code of a command that failed, for pipefail", async () => {
    // migrate reports an unreadable file on stdout and exits 2.
    const { code, stderr } = await runClosed(["migrate", resolve(PKG, "no-such-file.orm.yaml")]);
    expect(stderr).toBe("");
    expect(code).toBe(2);
  });

  it("covers stderr too, as `2>&1 | head` closes both", async () => {
    // An unknown --format is reported on stderr, with exit 2.
    const { code } = await runClosed(["migrate", "--format", "bogus", "x.orm.yaml"], true);
    expect(code).toBe(2);
  });
});
