/**
 * A command line the CLI rejects exits 2, "could not answer", on every
 * command (docs/specs/cli-usage-exit-code.spec.md, barwise-o5y).
 *
 * Exit 1 is a finding for `migrate --check`, `rename --check`,
 * `lineage status` and `import batch`, so a mistyped option that exited 1
 * read as one: the gate contract's "a refusal never uses the finding code"
 * (docs/adr/gate-refusal-contract.md).
 *
 * Most cases go through `runCli`, which reads the code createProgram's
 * override throws. The last case runs the built `dist/index.js` as a child
 * process, against the package's rule that command tests go through
 * `runCli`, because the entry's own catch is what turns that error into an
 * exit code and `runCli` never reaches it. It reads `dist`: a bare
 * `npx vitest run` after a source edit tests a stale build (turbo's `test`
 * depends on `build`, so CI is fresh). The bundle's catch is tested in
 * releaseBundle.test.ts.
 */
import type { Command } from "commander";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createProgram } from "../src/cli.js";
import { runCli, warmPromptCommand } from "./workspace/run.js";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The tree walk below runs `prompt` subcommands.
warmPromptCommand();

describe("a rejected command line exits 2", () => {
  const cases: Array<[string, string[], RegExp]> = [
    ["an unknown option", ["rename", "m.orm.yaml", "--bogus"], /unknown option '--bogus'/],
    ["an unknown option on a --check command", ["migrate", "--check", "--bogus"], /unknown option/],
    ["an option missing its value", ["rename", "m.orm.yaml", "--object-type"], /argument missing/],
    ["a missing argument", ["validate"], /missing required argument 'file'/],
    ["an extra argument", ["validate", "a.orm.yaml", "b.orm.yaml"], /too many arguments/],
    ["a missing required option", ["import", "batch", "/dev/null"], /required option/],
    ["an unknown command", ["bogus"], /unknown command 'bogus'/],
    ["a command group with no subcommand", ["lineage"], /Usage: barwise lineage/],
    ["no command at all", [], /Usage: barwise/],
    ["help for an unknown command", ["help", "bogus"], /Usage: barwise/],
    ["the --api-key refusal", ["review", "/dev/null", "--api-key", "k"], /--api-key was removed/],
  ];

  for (const [what, argv, message] of cases) {
    it(`on ${what}: barwise ${argv.join(" ")}`, async () => {
      const r = await runCli(argv);
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toMatch(message);
    });
  }

  it("--help and --version still exit 0", async () => {
    expect((await runCli(["--help"])).exitCode).toBe(0);
    expect((await runCli(["validate", "--help"])).exitCode).toBe(0);
    expect((await runCli(["--version"])).exitCode).toBe(0);
  });

  it("on every command the program builds, however it was added", async () => {
    // Read from the program rather than listed, so a command added later is
    // checked here without anyone remembering to. Each is loaded alone, as
    // the bin entry loads it. A command that missed the override would call
    // process.exit, which vitest throws with no code, and runCli reads as 1.
    const paths = (c: Command, path: string[]): string[][] =>
      c.commands.flatMap((s) => [[...path, s.name()], ...paths(s, [...path, s.name()])]);
    const all = paths(await createProgram(), []);
    expect(all.length).toBeGreaterThan(20);

    const exits: Record<string, number> = {};
    for (const path of all) {
      exits[path.join(" ")] = (await runCli([...path, "--zzz-not-an-option"])).exitCode;
    }
    expect(Object.entries(exits).filter(([, code]) => code !== 2)).toEqual([]);
  }, 120_000);

  it("through the built entry, as a user runs it", () => {
    const r = spawnSync(process.execPath, [
      resolve(pkgRoot, "dist/index.js"),
      "migrate",
      "--check",
      "--bogus",
    ], {
      encoding: "utf8",
    });
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain("unknown option '--bogus'");
  });
});
