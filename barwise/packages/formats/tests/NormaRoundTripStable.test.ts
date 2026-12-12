/**
 * A barwise model's NORMA export is a fixed point of one round trip:
 * export it, import the file, export again, and the two documents are
 * byte for byte the same (barwise-3px). Run over the promptlab reference
 * models, which cover most of what an extraction produces.
 *
 * The models in KNOWN_DIFFERENT still change on a round trip, each for a
 * reason with its own issue. Their test asserts that they still differ, so
 * fixing one fails here until its entry is removed.
 */
import { OrmYamlSerializer } from "@barwise/core";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NormaExportFormat } from "../src/norma/NormaExportFormat.js";
import { NormaImportFormat } from "../src/norma/NormaImportFormat.js";

const EVALS = resolve(import.meta.dirname, "../../promptlab/evals");
const SUFFIX = ".reference.orm.yaml";
const MODELS = readdirSync(EVALS).filter((f) => f.endsWith(SUFFIX)).map((f) =>
  f.slice(0, -SUFFIX.length)
).sort();

const KNOWN_DIFFERENT: Readonly<Record<string, string>> = {
  // A populated reference-mode entity comes back with its reference mode
  // expanded into an explicit fact type and value type.
  "freight-corrections": "barwise-qed",
  // A uuid data type is dropped on import. Pull request #1060 (part of
  // barwise-ro8) fixes it; whichever of the two merges second removes this
  // row, since the test then fails until it does.
  "incident-response": "barwise-ro8",
};

/** The first export and the export of its own import. */
function roundTrip(name: string): [string, string] {
  const model = new OrmYamlSerializer().deserialize(
    readFileSync(resolve(EVALS, name + SUFFIX), "utf-8"),
  );
  const exporter = new NormaExportFormat();
  const first = exporter.export(model).text;
  const second = exporter.export(new NormaImportFormat().parse(first).model).text;
  return [first, second];
}

describe("NORMA export after one round trip", () => {
  it("finds the reference models", () => {
    expect(MODELS.length).toBeGreaterThanOrEqual(10);
    for (const name of Object.keys(KNOWN_DIFFERENT)) expect(MODELS).toContain(name);
  });

  it.each(MODELS.filter((m) => !(m in KNOWN_DIFFERENT)))("%s: writes the same document", (name) => {
    const [first, second] = roundTrip(name);
    expect(second).toBe(first);
  });

  it.each(Object.entries(KNOWN_DIFFERENT))("%s: still differs (%s)", (name) => {
    const [first, second] = roundTrip(name);
    expect(second).not.toBe(first);
  });
});
