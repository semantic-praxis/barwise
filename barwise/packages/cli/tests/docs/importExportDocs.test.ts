/**
 * docs/IMPORT_EXPORT.md describes the format registry; this keeps it the
 * registry's description.
 *
 * The guide was written by hand against a six-format registry and was not
 * checked against anything. By the time barwise-4hh was filed the registry
 * held ten formats, four of them absent from the guide, and the guide told
 * readers that DDL export wrote ANSI SQL with no way to choose a dialect
 * (docs/specs/import-export-guide-truth.spec.md). So the three things in the
 * guide that are facts about the registry are read back from it here:
 *
 * - the format matrix: one row per registered format, in any order, saying
 *   whether it imports, whether it exports, and whether an export is one file
 *   or several. "Several" is what the exporter does on a real model (it
 *   returns `files`), not a field anyone declared, so a format that changes
 *   its output shape fails here.
 * - the `**Format name**:` lines: under "## Exports" one per exporter, under
 *   "## Imports" one per importer, so a format with no section fails.
 * - the DDL dialect table: one row per SQL dialect, each cell the channel the
 *   dialect's capability profile routes that constraint kind to.
 *
 * A heading or table the test looks for and cannot find refuses, naming it,
 * rather than comparing against nothing. Prose (confidence, what a format
 * loses) is not checked; it cannot be read back from the registry.
 *
 * It lives in the CLI package because the CLI is the one package that
 * registers every format.
 */
import { registerCodeFormats } from "@barwise/code-analysis";
import { listExporters, listFormats, listImporters, OrmYamlSerializer } from "@barwise/core";
import { resolveDialectProfile } from "@barwise/core/mapping";
import { SQL_DIALECTS } from "@barwise/core/sql";
import { registerDbtFormats } from "@barwise/dbt";
import { registerStandardFormats } from "@barwise/formats";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

registerStandardFormats();
registerDbtFormats();
registerCodeFormats();

const BARWISE = fileURLToPath(new URL("../../../../", import.meta.url));
const GUIDE = readFileSync(`${BARWISE}docs/IMPORT_EXPORT.md`, "utf8");
const FIXTURE = `${BARWISE}examples/models/order-handover.orm.yaml`;

/** The text under a heading, up to the next heading of the same or higher level. */
function section(text: string, heading: string): string {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`IMPORT_EXPORT.md has no "${heading}" heading`);
  const level = /^#+/.exec(heading)![0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#+) /.exec(lines[i]!);
    if (m && m[1]!.length <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

/** The body rows of the first markdown table in `text`, cells trimmed. */
function tableRows(text: string, where: string): string[][] {
  const lines = text.split("\n");
  const first = lines.findIndex((l) => l.trimStart().startsWith("|"));
  const after = first === -1
    ? -1
    : lines.findIndex((l, i) => i > first && !l.trimStart().startsWith("|"));
  const rows = (first === -1 ? [] : lines.slice(first, after === -1 ? undefined : after))
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.trim())
    );
  if (rows.length < 2) throw new Error(`IMPORT_EXPORT.md has no table under "${where}"`);
  return rows.slice(2);
}

/** Strip one pair of backticks. */
const bare = (cell: string): string => cell.replace(/^`(.*)`$/, "$1");

function formatNames(text: string): string[] {
  return [...text.matchAll(/^\*\*Format name\*\*: `([^`]+)`$/gm)].map((m) => m[1]!).sort();
}

const sorted = (names: Iterable<string>): string[] => [...names].sort();

describe("IMPORT_EXPORT.md against the format registry", () => {
  it("has a matrix row for every registered format, saying what it does", () => {
    const model = new OrmYamlSerializer().deserialize(readFileSync(FIXTURE, "utf8"));
    const expected = listFormats().map((f) => {
      let writes = "--";
      if (f.exporter) {
        const files = f.exporter.export(model, { annotate: false }).files;
        writes = files !== undefined && files.length > 0 ? "several files" : "one file";
      }
      return [f.name, f.importer ? "Yes" : "--", f.exporter ? "Yes" : "--", writes];
    });
    const rows = tableRows(section(GUIDE, "## Format matrix"), "## Format matrix")
      .map(([name, ...rest]) => [bare(name!), ...rest]);
    expect(rows.sort((a, b) => a[0]!.localeCompare(b[0]!)))
      .toEqual(expected.sort((a, b) => a[0]!.localeCompare(b[0]!)));
  });

  it("gives every exporter a section under Exports", () => {
    expect(formatNames(section(GUIDE, "## Exports")))
      .toEqual(sorted(listExporters().map((f) => f.name)));
  });

  it("gives every importer a section under Imports", () => {
    expect(formatNames(section(GUIDE, "## Imports")))
      .toEqual(sorted(listImporters().map((f) => f.name)));
  });

  it("lists every SQL dialect with the channel its profile gives each constraint", () => {
    const rows = tableRows(section(GUIDE, "#### Dialects"), "#### Dialects")
      .map(([name, ...rest]) => [bare(name!), ...rest]);
    const expected = SQL_DIALECTS.map((d) => {
      const p = resolveDialectProfile(d);
      return [d, p.primaryKey, p.foreignKey, p.unique, p.check];
    });
    expect(rows).toEqual(expected);
  });
});
