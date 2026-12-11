/**
 * `import model` decides what it can run from the importer's declared
 * `inputKind` as well as from whether it has a `parse` (barwise-1075). No
 * registered format today has both a sync `parse` and `inputKind:
 * "directory"`, so this registers one. It is a file of its own because the
 * registry is per process: the fake would otherwise show up in
 * importFormats.test.ts, whose check that every importer has a subcommand
 * it would fail.
 */
import { OrmModel, registerFormat } from "@barwise/core";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../workspace/run.js";

const NAME = "directory-with-parse-test";
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "barwise-import-kind-"));
  registerFormat({
    name: NAME,
    description: "a directory format that also has a sync parse",
    importer: {
      name: NAME,
      description: "a directory format that also has a sync parse",
      inputKind: "directory",
      parse: () => ({ model: new OrmModel({ name: "x" }), warnings: [], confidence: "high" }),
    },
  });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("import model and a directory format that has a parse", () => {
  it("does not offer it in --help", async () => {
    const help = await runCli(["import", "model", "--help"]);
    expect(help.stdout).toContain("ddl");
    expect(help.stdout).not.toContain(NAME);
  });

  it("refuses it, given a file, as a directory format", async () => {
    const file = join(dir, "input.txt");
    writeFileSync(file, "not empty");
    const result = await runCli(["import", "model", file, "--format", NAME]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`format "${NAME}" reads a directory`);
  });
});
