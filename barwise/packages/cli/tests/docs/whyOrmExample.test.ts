/**
 * The README's "Why it is worth learning" section quotes barwise's output for
 * examples/models/order-handover.orm.yaml; this keeps the quote true.
 *
 * Two claims are checked against a fresh derivation, not against a copy:
 *
 * - The blockquoted sentence is what the verbalizer says for the model's
 *   exclusive-or constraint. A wording change in the verbalizer fails here
 *   instead of leaving the README quoting a sentence barwise no longer prints.
 * - The DDL export writes that rule as the CHECK the README quotes, on
 *   sales_order, in every dialect that has CHECK, and as the sentence in a
 *   comment above CREATE TABLE sales_order in the three that do not
 *   (ddl-role-choice-check.spec.md, barwise-qly). The README names both, so
 *   a change to the predicate or to the dialect list fails here.
 */

import { isExclusiveOr, OrmYamlSerializer } from "@barwise/core";
import { resolveDialectProfile } from "@barwise/core/mapping";
import { SQL_DIALECTS } from "@barwise/core/sql";
import { Verbalizer } from "@barwise/core/verbalization";
import { DdlExportFormat } from "@barwise/formats";
import { MAX_SAMPLES, MIN_SAMPLES } from "@barwise/llm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "../workspace/run.js";

const REPO_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const README = "README.md";
const EXAMPLE = "barwise/examples/models/order-handover.orm.yaml";
const SHOP_DIR = "barwise/examples/getting-started/";
const readme = readFileSync(`${REPO_ROOT}${README}`, "utf8");
const model = new OrmYamlSerializer().deserialize(readFileSync(`${REPO_ROOT}${EXAMPLE}`, "utf8"));

const xor = model.constraints.find(isExclusiveOr);
const sentence = new Verbalizer()
  .verbalizeModel(model)
  .find((v) => xor !== undefined && v.sourceElementId === xor.id)?.text;

describe("README: Why it is worth learning", () => {
  it("quotes the verbalizer's sentence for the example's exclusive-or", () => {
    expect(sentence).toMatch(/either .* or .* but not both/);
    expect(readme).toContain(`> ${sentence}\n`);
  });

  // The README tells the reader to run this command to see the sentence, so
  // the command has to print it, not just the Verbalizer underneath it.
  it("prints that sentence from the command the README gives", async () => {
    // Derived from EXAMPLE, so moving the file cannot leave the README's
    // command pointing at the old path while this test loads the new one.
    expect(EXAMPLE.startsWith("barwise/")).toBe(true);
    const fromBarwise = EXAMPLE.slice("barwise/".length);
    expect(readme).toContain(`Run \`barwise verbalize ${fromBarwise}\` from \`barwise/\``);
    const result = await runCli(["verbalize", `${REPO_ROOT}${EXAMPLE}`]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.split("\n").map((line) => line.trim())).toContain(sentence);
  });

  const CHECK =
    "CHECK (CASE WHEN address IS NULL THEN 0 ELSE 1 END + CASE WHEN store_code IS NULL THEN 0 ELSE 1 END = 1)";
  // Named in the README; the profile decides, so a dialect that gains or
  // loses CHECK fails the test below rather than leaving the list stale.
  const NO_CHECK = ["snowflake", "bigquery", "redshift"];
  const NAMES: Record<string, string> = {
    snowflake: "Snowflake",
    bigquery: "BigQuery",
    redshift: "Redshift",
  };

  it("quotes the CHECK the export writes, and names the dialects without one", () => {
    expect(readme).toContain(`\`${CHECK}\``);
    expect(readme).toContain(
      `${
        NO_CHECK.map((d) => NAMES[d]).join(", ").replace(/, (?=[^,]*$)/, " and ")
      } have no \`CHECK\``,
    );
    // Databricks profiles CHECK as native but refuses it inside CREATE
    // TABLE (barwise-f0n); the README says so until the export moves it.
    expect(readme).toContain("Databricks takes a `CHECK` only through `ALTER TABLE`");
    expect(SQL_DIALECTS.filter((d) => resolveDialectProfile(d).check === "absent").sort())
      .toEqual([...NO_CHECK].sort());
  });

  // Every dialect the export accepts, with annotations (the default a
  // README reader gets) and without (`--no-annotate`).
  it.each(
    SQL_DIALECTS.flatMap((dialect) => [true, false].map((annotate) => ({ dialect, annotate }))),
  )(
    "the DDL export writes the rule as the README says: $dialect, annotate $annotate",
    ({ dialect, annotate }) => {
      const { text } = new DdlExportFormat().export(model, { dialect, annotate });
      const table = text.indexOf("CREATE TABLE sales_order (");
      const body = text.slice(table, text.indexOf(");", table));
      if (!NO_CHECK.includes(dialect)) {
        expect(body).toContain(CHECK);
        expect(text).not.toContain(sentence);
        return;
      }
      expect(text).not.toMatch(/\bcheck\s*\(/i);
      const comment = text.indexOf(
        `-- Constraint (CHECK is not supported by ${dialect}): ${sentence}\n`,
      );
      expect(comment).toBeGreaterThanOrEqual(0);
      expect(table).toBeGreaterThan(comment);
      // Above this table, not trailing a previous one.
      expect(text.slice(comment, table)).not.toMatch(/CREATE TABLE|\);/);
    },
  );
});

// The Quick start quotes barwise output and a CLI limit too; the same rule
// holds there: what the README says barwise prints, barwise prints.
describe("README: Quick start", () => {
  it("quotes a sentence step 3's command really prints for the sample model", async () => {
    const quoted = "Each SalesOrder is placed by at least one Customer";
    expect(readme).toContain(`(${SHOP_DIR})`);
    expect(readme).toContain("`barwise verbalize shop.orm.yaml --counterexamples`");
    expect(readme).toContain(`("${quoted}")`);
    const result = await runCli([
      "verbalize",
      `${REPO_ROOT}${SHOP_DIR}shop.orm.yaml`,
      "--counterexamples",
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.split("\n").map((line) => line.trim())).toContain(`${quoted}.`);
  });

  // MIN_SAMPLES and MAX_SAMPLES bound the sampling path the bullet
  // describes; --samples 1 is accepted too, as the plain single extraction.
  it("states the range of the multi-sample path (MIN_SAMPLES to MAX_SAMPLES)", () => {
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
    expect(readme).toContain(`${words[MIN_SAMPLES]} to ${words[MAX_SAMPLES]} times`);
  });
});
