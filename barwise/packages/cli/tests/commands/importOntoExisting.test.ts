/**
 * Every format and code import onto an `--output` that already holds a
 * model (import-merge-review.spec.md, workstream 4). Each one used to
 * overwrite the file; now each merges into it through the per-change
 * review, refuses with no terminal and no `--yes`, and refuses a file that
 * is not a model. The tests run without a terminal, so the review itself
 * is `--yes` here; the keys are tested in `workspace/mergeReview.test.ts`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../workspace/run.js";

let dir: string;
let out: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "barwise-import-onto-existing-"));
  out = join(dir, "model.orm.yaml");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The model already on disk: one hand-kept table the next import does not know. */
async function writeExisting(): Promise<string> {
  const ddl = join(dir, "legacy.ddl");
  writeFileSync(
    ddl,
    "CREATE TABLE legacy_accounts (\n  id INT PRIMARY KEY,\n  label VARCHAR(50) NOT NULL\n);\n",
  );
  const result = await runCli(["import", "model", ddl, "--format", "ddl", "--output", out]);
  expect(result.exitCode).toBe(0);
  const yaml = readFileSync(out, "utf-8");
  expect(yaml).toContain("name: LegacyAccounts");
  return yaml;
}

interface Case {
  readonly name: string;
  /** Write the source and return the command's arguments, before `--output`. */
  readonly args: () => string[];
  /** An object type the import adds, or undefined when it finds none. */
  readonly adds: string | undefined;
}

const CASES: readonly Case[] = [
  {
    name: "import model --format ddl",
    args: () => {
      const file = join(dir, "users.ddl");
      writeFileSync(
        file,
        "CREATE TABLE users (\n  id INT PRIMARY KEY,\n  name VARCHAR(100) NOT NULL\n);\n",
      );
      return ["import", "model", file, "--format", "ddl"];
    },
    adds: "Users",
  },
  {
    name: "import sql",
    args: () => {
      const file = join(dir, "customers.sql");
      writeFileSync(
        file,
        "CREATE TABLE customers (\n  id INT PRIMARY KEY,\n  name VARCHAR(100) NOT NULL\n);\n",
      );
      return ["import", "sql", file];
    },
    adds: "Customers",
  },
  {
    name: "import norma",
    args: () => {
      const file = join(dir, "people.orm");
      writeFileSync(
        file,
        `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-01/ORMRoot" xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore">
  <orm:ORMModel id="model1" Name="Test">
    <orm:Objects>
      <orm:EntityType id="et1" Name="Person" _ReferenceMode="id" />
    </orm:Objects>
  </orm:ORMModel>
</ormRoot:ORM2>`,
      );
      return ["import", "norma", file];
    },
    adds: "Person",
  },
  {
    name: "import dbt",
    args: () => {
      const project = join(dir, "dbt");
      mkdirSync(join(project, "models"), { recursive: true });
      writeFileSync(
        join(project, "models", "orders.yml"),
        "models:\n  - name: orders\n    columns:\n      - name: order_id\n        data_tests: [not_null, unique]\n",
      );
      return ["import", "dbt", project];
    },
    adds: "Orders",
  },
  {
    // No language server here, so the regex fallback finds nothing: every
    // element of the existing model is a removal, and none is applied.
    name: "import typescript",
    args: () => {
      const project = join(dir, "ts");
      mkdirSync(join(project, "src"), { recursive: true });
      writeFileSync(join(project, "src", "index.ts"), "export const x = 1;\n");
      return ["import", "typescript", project];
    },
    adds: undefined,
  },
];

describe.each(CASES)("barwise $name onto an existing model", ({ args, adds }) => {
  it("refuses with exit 2 and leaves the file as it was when there is no terminal and no --yes", async () => {
    const before = await writeExisting();

    const result = await runCli([...args(), "--output", out]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Pass --yes");
    // Refused before the import ran, not after.
    expect(result.stderr).not.toContain("Importing ORM model");
    expect(readFileSync(out, "utf-8")).toBe(before);
  });

  it("merges under --yes: keeps what only the file had, and adds what the import found", async () => {
    const before = await writeExisting();

    const result = await runCli([...args(), "--output", out, "--yes"]);

    expect(result.exitCode).toBe(0);
    const after = readFileSync(out, "utf-8");
    expect(after).toContain("name: LegacyAccounts");
    if (adds) {
      expect(after).toContain(`name: ${adds}`);
    } else {
      expect(result.stderr).toContain(`No change applied -- ${out} was left unchanged.`);
      expect(after).toBe(before);
    }
  });

  it("refuses with exit 1 and leaves the file as it was when it is not a model", async () => {
    writeFileSync(out, "notes: this is not a model\n");

    const result = await runCli([...args(), "--output", out, "--yes"]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`${out} exists but is not a readable ORM model`);
    expect(readFileSync(out, "utf-8")).toBe("notes: this is not a model\n");
  });
});
