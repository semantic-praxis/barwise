/**
 * The import and export guide restates what the format registry holds;
 * this keeps the two in agreement.
 *
 * `docs/IMPORT_EXPORT.md` names the registered formats three ways: a row
 * per format in its matrix, a section per importer under "## Imports", and
 * a section per exporter under "## Exports". None of that is generated --
 * the registry has no prose -- so it is a copy that must agree with code,
 * and before this test it had drifted: the matrix had six rows for ten
 * formats, called dbt export-only and NORMA import-only, and listed
 * Transcript, which is a command and not a format (barwise-4hh,
 * docs/specs/import-export-guide.spec.md, workstream 1).
 *
 * The test reads both sides: the registry after the three registration
 * calls the CLI makes, and the guide's matrix and section headings. It
 * also checks each import section's Input line against the importer,
 * which is the one per-format fact about input shape the registry holds.
 * Export Output lines are not checked: what an export writes is known only
 * by running it.
 *
 * A heading maps to registry names through HEADINGS below. A heading the
 * table does not know fails, so a new section cannot escape the check by
 * being named in a way the parser skips.
 *
 * Workstream 2 adds two checks. The DDL dialect table is read against
 * `SQL_DIALECTS` and each dialect's capability profile, cell by cell, so a
 * change to `DIALECT_PROFILES` fails here until the guide says so. And
 * every export section has a "What it drops" list whose entries each say
 * "format limit" or name a tracker issue that exists. Whether a list is
 * complete is not checkable from the registry; the trial's round trips
 * check the ddl, openapi, dbt and norma lists indirectly.
 */

import { registerCodeFormats } from "@barwise/code-analysis";
import { type FormatDescriptor, listFormats } from "@barwise/core";
import { resolveDialectProfile } from "@barwise/core/mapping";
import { SQL_DIALECTS } from "@barwise/core/sql";
import { registerDbtFormats } from "@barwise/dbt";
import { registerStandardFormats } from "@barwise/formats";
import { MAX_SAMPLES, MIN_SAMPLES } from "@barwise/llm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const GUIDE = fileURLToPath(new URL("../../../../docs/IMPORT_EXPORT.md", import.meta.url));
const CLI_REFERENCE = fileURLToPath(new URL("../../../../docs/CLI.md", import.meta.url));
const TRACKER = fileURLToPath(new URL("../../../../../.beads/issues.jsonl", import.meta.url));

/** Section heading (after `### `) to the registry names it documents. */
const HEADINGS: Readonly<Record<string, readonly string[]>> = {
  "DDL (SQL)": ["ddl"],
  "OpenAPI": ["openapi"],
  "dbt": ["dbt"],
  "Avro": ["avro"],
  "NORMA XML": ["norma"],
  "Ossie": ["ossie"],
  "SQL": ["sql"],
  "TypeScript": ["typescript"],
  // Java and Kotlin share their extraction, so they share a section.
  "Java and Kotlin": ["java", "kotlin"],
};

/** The slice of a FormatDescriptor this check reads. */
interface Registered {
  readonly name: string;
  readonly importer?: { readonly inputKind?: string; readonly parseAsync?: unknown; };
  readonly exporter?: unknown;
}

type Input = "a file" | "a directory" | "a file or a directory";

/** What an import section's Input line must say, read from the importer. */
function expectedInput(importer: NonNullable<Registered["importer"]>): Input {
  if (importer.inputKind === "directory") return "a directory";
  if (importer.parseAsync !== undefined) return "a file or a directory";
  return "a file";
}

interface Section {
  readonly heading: string;
  readonly line: number;
  readonly body: string[];
}

/** The `### ` sections under one `## ` heading, up to the next `## `. */
function sections(lines: readonly string[], h2: string): Section[] {
  const start = lines.findIndex((l) => l === `## ${h2}`);
  if (start < 0) return [];
  const out: Section[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith("## ")) break;
    if (l.startsWith("### ")) {
      out.push({ heading: l.slice(4).trim(), line: i + 1, body: [] });
    } else {
      out.at(-1)?.body.push(l);
    }
  }
  return out;
}

interface Row {
  readonly name: string;
  readonly line: number;
  readonly imports: boolean;
  readonly exports: boolean;
  /** A cell that is neither `Yes` nor `--`, if any. */
  readonly bad: string | undefined;
}

interface Matrix {
  readonly rows: Row[];
  /** Table lines that are neither the header, the separator nor a row. */
  readonly unreadable: { readonly line: number; readonly text: string; }[];
}

/** The matrix rows under `## Format matrix`: `| \`name\` | Yes | -- |`. */
function matrix(lines: readonly string[]): Matrix | undefined {
  const start = lines.findIndex((l) => l === "## Format matrix");
  if (start < 0) return undefined;
  const rows: Row[] = [];
  const unreadable: Matrix["unreadable"] = [];
  for (let i = start + 1; i < lines.length && !lines[i]!.startsWith("## "); i++) {
    const line = lines[i]!;
    const m = /^\|\s*`([^`]+)`\s*\|([^|]*)\|([^|]*)\|\s*$/.exec(line);
    if (!m) {
      // A table line the row pattern misses (an unquoted name, a fourth
      // column) would otherwise drop out of every check below in silence.
      const header = /^\|\s*Format\s*\|\s*Import\s*\|\s*Export\s*\|\s*$/.test(line);
      const separator = /^\|[\s:|-]+\|\s*$/.test(line);
      if (line.trimStart().startsWith("|") && !header && !separator) {
        unreadable.push({ line: i + 1, text: line.trim() });
      }
      continue;
    }
    const cells = [m[2]!.trim(), m[3]!.trim()];
    // Only the two values the guide uses: anything else would read as "no".
    const bad = cells.find((c) => c !== "Yes" && c !== "--");
    rows.push({
      name: m[1]!,
      line: i + 1,
      imports: cells[0] === "Yes",
      exports: cells[1] === "Yes",
      bad,
    });
  }
  return { rows, unreadable };
}

/** Every disagreement between the guide and the registry, one line each. */
function problems(markdown: string, formats: readonly Registered[]): string[] {
  const lines = markdown.split("\n");
  const byName = new Map(formats.map((f) => [f.name, f]));
  const out: string[] = [];

  const table = matrix(lines);
  if (table === undefined || table.rows.length === 0) {
    // A parse that found nothing would pass every check below vacuously.
    return ["the guide has no `## Format matrix` table the test can read"];
  }
  for (const u of table.unreadable) {
    out.push(
      `matrix line ${u.line}: "${u.text}" is not a row the test can read; a row is | \`name\` | Yes or -- | Yes or -- |`,
    );
  }
  const rows = table.rows;
  const seen = new Set<string>();
  for (const row of rows) {
    const f = byName.get(row.name);
    if (!f) {
      out.push(`matrix line ${row.line}: \`${row.name}\` is not a registered format`);
      continue;
    }
    if (seen.has(row.name)) out.push(`matrix line ${row.line}: \`${row.name}\` has a second row`);
    seen.add(row.name);
    if (row.bad !== undefined) {
      out.push(
        `matrix line ${row.line}: \`${row.name}\` has the cell "${row.bad}"; a cell is Yes or --`,
      );
      continue;
    }
    if (row.imports !== (f.importer !== undefined)) {
      out.push(
        `matrix line ${row.line}: \`${row.name}\` Import is ${row.imports ? "Yes" : "--"}, but it ${
          f.importer ? "has" : "has no"
        } importer`,
      );
    }
    if (row.exports !== (f.exporter !== undefined)) {
      out.push(
        `matrix line ${row.line}: \`${row.name}\` Export is ${row.exports ? "Yes" : "--"}, but it ${
          f.exporter ? "has" : "has no"
        } exporter`,
      );
    }
  }
  for (const f of formats) {
    if (!seen.has(f.name)) out.push(`matrix: \`${f.name}\` is registered and has no row`);
  }

  for (const [h2, side] of [["Imports", "importer"], ["Exports", "exporter"]] as const) {
    const documented = new Set<string>();
    for (const s of sections(lines, h2)) {
      const names = HEADINGS[s.heading];
      if (!names) {
        out.push(
          `line ${s.line}: "### ${s.heading}" under ${h2} is not a heading the test knows; add it to HEADINGS`,
        );
        continue;
      }
      for (const name of names) {
        const f = byName.get(name);
        if (!f) {
          out.push(`line ${s.line}: "### ${s.heading}" names \`${name}\`, which is not registered`);
          continue;
        }
        if (f[side] === undefined) {
          out.push(
            `line ${s.line}: "### ${s.heading}" is under ${h2}, but \`${name}\` has no ${side}`,
          );
          continue;
        }
        if (documented.has(name)) {
          out.push(`line ${s.line}: \`${name}\` has a second section under ${h2}`);
          continue;
        }
        documented.add(name);
        if (side === "importer") {
          const want = expectedInput(f.importer!);
          const inputLine = s.body.find((l) => l.startsWith("**Input**:"));
          const got = inputLine
            ? /^\*\*Input\*\*:\s*(a file or a directory|a directory|a file)\b/.exec(inputLine)?.[1]
            : undefined;
          if (got !== want) {
            out.push(
              `line ${s.line}: \`${name}\` reads ${want}, but its Input line says ${
                got ?? "nothing the test can read"
              }`,
            );
          }
        }
      }
    }
    for (const f of formats) {
      if (f[side] !== undefined && !documented.has(f.name)) {
        out.push(`${h2}: \`${f.name}\` has an ${side} and no section`);
      }
    }
  }
  return out;
}

/** Every disagreement between the guide's `#### Dialects` table and the profiles. */
function dialectProblems(markdown: string): string[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => l === "#### Dialects");
  if (start < 0) return ["the guide has no `#### Dialects` table the test can read"];
  const rows: string[][] = [];
  for (let i = start + 1; i < lines.length && !/^#{1,4} /.test(lines[i]!); i++) {
    const m = /^\|\s*`([^`]+)`\s*\|(.*)\|\s*$/.exec(lines[i]!);
    if (m) rows.push([m[1]!, ...m[2]!.split("|").map((c) => c.trim())]);
  }
  if (rows.length === 0) return ["the guide has no `#### Dialects` table the test can read"];
  const out: string[] = [];
  const named = rows.map((r) => r[0]!);
  if (named.join(",") !== SQL_DIALECTS.join(",")) {
    out.push(
      `dialects: the table lists ${named.join(", ")}; the registry has ${SQL_DIALECTS.join(", ")}`,
    );
  }
  const kinds = ["primaryKey", "foreignKey", "unique", "check"] as const;
  for (const [name, ...cells] of rows) {
    if (!(SQL_DIALECTS as readonly string[]).includes(name!)) continue;
    const profile = resolveDialectProfile(name!);
    kinds.forEach((kind, k) => {
      if (cells[k] !== profile[kind]) {
        out.push(
          `dialects: \`${name}\` ${kind} is "${cells[k]}" in the guide and ${
            profile[kind]
          } in its profile`,
        );
      }
    });
  }
  return out;
}

/**
 * Every "What it drops" entry under Exports that names neither a format
 * limit nor an issue the tracker has, and every export section with no list.
 */
function dropProblems(markdown: string, issues: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const s of sections(markdown.split("\n"), "Exports")) {
    const at = s.body.findIndex((l) => l.startsWith("**What it drops**"));
    if (at < 0) {
      out.push(`line ${s.line}: "### ${s.heading}" has no **What it drops** list`);
      continue;
    }
    // The lead-in (up to the first entry) may cite issues too; the list
    // ends at the first blank line after an entry.
    let lead = s.body[at]!;
    const entries: string[] = [];
    for (const l of s.body.slice(at + 1)) {
      if (l.startsWith("- ")) entries.push(l.slice(2));
      else if (l.startsWith("  ") && entries.length > 0) {
        entries[entries.length - 1] += ` ${l.trim()}`;
      } else if (entries.length > 0) break;
      else lead += ` ${l.trim()}`;
    }
    const leadUnknown = [...lead.matchAll(/\bbarwise-[a-z0-9]+(?:\.[0-9]+)?\b/g)]
      .map((m) => m[0])
      .filter((id) => !issues.has(id));
    if (leadUnknown.length > 0) {
      out.push(
        `"### ${s.heading}" names ${leadUnknown.join(", ")}, which the tracker does not have`,
      );
    }
    if (entries.length === 0) {
      out.push(`line ${s.line}: "### ${s.heading}" has an empty **What it drops** list`);
    }
    for (const e of entries) {
      const ids = [...e.matchAll(/\bbarwise-[a-z0-9]+(?:\.[0-9]+)?\b/g)].map((m) => m[0]);
      const unknown = ids.filter((id) => !issues.has(id));
      if (unknown.length > 0) {
        out.push(
          `"### ${s.heading}" names ${unknown.join(", ")}, which the tracker does not have: ${
            e.slice(0, 60)
          }`,
        );
      } else if (ids.length === 0 && !/(?:^|\. )Format limit\b/.test(e)) {
        out.push(
          `"### ${s.heading}" has an entry with no issue and no "format limit": ${e.slice(0, 60)}`,
        );
      }
    }
  }
  return out;
}

registerStandardFormats();
registerDbtFormats();
registerCodeFormats();
const registered: readonly FormatDescriptor[] = listFormats();
const guide = readFileSync(GUIDE, "utf8");
const trackerIds: ReadonlySet<string> = new Set(
  readFileSync(TRACKER, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => (JSON.parse(l) as { id: string; }).id),
);

/** The guide with one literal edit, which must apply exactly once. */
function planted(from: string, to: string): string {
  const at = guide.indexOf(from);
  if (at < 0 || guide.indexOf(from, at + 1) >= 0) {
    throw new Error(`planted edit does not match exactly once: ${from}`);
  }
  return guide.slice(0, at) + to + guide.slice(at + from.length);
}

describe("docs/IMPORT_EXPORT.md agrees with the format registry", () => {
  it("reads a registry with every connector's formats", () => {
    // Guards the registration calls: a missing one would shrink both sides.
    expect(registered.map((f) => f.name).sort()).toEqual(
      ["avro", "dbt", "ddl", "java", "kotlin", "norma", "openapi", "ossie", "sql", "typescript"],
    );
  });

  it("has a matrix row and a section for each registered format, and nothing else", () => {
    expect(problems(guide, registered)).toEqual([]);
  });

  describe("fails on each kind of drift, naming the format", () => {
    const cases: [string, string, string, RegExp][] = [
      [
        "a row removed",
        "| `avro`       | --     | Yes    |\n",
        "",
        /`avro` is registered and has no row/,
      ],
      [
        "a row for an unregistered name",
        "| `kotlin`     | Yes    | --     |\n",
        "| `kotlin`     | Yes    | --     |\n| `parquet` | -- | Yes |\n",
        /`parquet` is not a registered format/,
      ],
      [
        "a capability cell flipped",
        "| `dbt`        | Yes    | Yes    |",
        "| `dbt`        | --     | Yes    |",
        /`dbt` Import is --, but it has importer/,
      ],
      [
        "an export section removed",
        "### Ossie\n\n**Format name**: `ossie`\n\n**Output**",
        "#### Ossie\n\n**Output**",
        /Exports: `ossie` has an exporter and no section/,
      ],
      [
        "a section under the wrong direction",
        "## Imports\n",
        "## Imports\n\n### Avro\n",
        /"### Avro" is under Imports, but `avro` has no importer/,
      ],
      [
        "a second section for one format",
        "## Imports\n",
        "## Imports\n\n### dbt\n\n**Input**: a directory.\n",
        /`dbt` has a second section under Imports/,
      ],
      [
        "a cell that is neither Yes nor --",
        "| `sql`        | Yes    | --     |",
        "| `sql`        | Yes (dir) | --     |",
        /`sql` has the cell "Yes \(dir\)"/,
      ],
      [
        "a row whose name is not in backticks",
        "| `kotlin`     | Yes    | --     |\n",
        "| `kotlin`     | Yes    | --     |\n| Transcript | Yes | -- |\n",
        /"\| Transcript \| Yes \| -- \|" is not a row the test can read/,
      ],
      [
        "a heading the test does not know",
        "### SQL\n",
        "### Raw SQL\n",
        /"### Raw SQL" under Imports is not a heading the test knows/,
      ],
    ];
    for (const [what, from, to, why] of cases) {
      it(what, () => {
        expect(problems(planted(from, to), registered).join("\n")).toMatch(why);
      });
    }

    // The dbt Input line is not unique text, so this edit goes by section.
    it("an Input line that disagrees with the importer", () => {
      const lines = guide.split("\n");
      const dbtImport = sections(lines, "Imports").find((s) => s.heading === "dbt")!;
      const at = lines.findIndex((l, i) => i >= dbtImport.line && l.startsWith("**Input**:"));
      lines[at] = "**Input**: a file.";
      expect(problems(lines.join("\n"), registered).join("\n")).toMatch(
        /`dbt` reads a directory, but its Input line says a file/,
      );
    });

    it("a guide whose matrix it cannot read", () => {
      expect(problems(planted("## Format matrix", "## Formats"), registered)).toEqual([
        "the guide has no `## Format matrix` table the test can read",
      ]);
    });
  });
});

describe("docs/IMPORT_EXPORT.md's dialect table agrees with the dialect profiles", () => {
  it("lists every dialect, in order, with the channel its profile gives each constraint", () => {
    expect(dialectProblems(guide)).toEqual([]);
  });

  it("fails on a cell that disagrees with the profile", () => {
    const wrong = planted(
      "| `snowflake`  | informational | informational | informational | absent |",
      "| `snowflake`  | informational | informational | native        | absent |",
    );
    expect(dialectProblems(wrong).join("\n")).toMatch(
      /`snowflake` unique is "native" in the guide and informational in its profile/,
    );
  });

  it("fails on a dialect missing from the table", () => {
    const wrong = planted(
      "| `redshift`   | informational | informational | informational | absent |\n",
      "",
    );
    expect(dialectProblems(wrong).join("\n")).toMatch(/the table lists .*; the registry has/);
  });

  it("refuses a guide with no table it can read", () => {
    expect(dialectProblems(planted("#### Dialects", "#### SQL dialects"))).toEqual([
      "the guide has no `#### Dialects` table the test can read",
    ]);
  });
});

describe("docs/IMPORT_EXPORT.md says what each export drops", () => {
  it("has a list under every export, each entry a format limit or a tracked issue", () => {
    expect(dropProblems(guide, trackerIds)).toEqual([]);
  });

  it("fails on an entry with neither", () => {
    const wrong = planted(
      "- Primary keys: written only as the item path's parameters. Format\n  limit: JSON Schema has no key.",
      "- Primary keys: written only as the item path's parameters.",
    );
    expect(dropProblems(wrong, trackerIds).join("\n")).toMatch(
      /"### OpenAPI" has an entry with no issue and no "format limit"/,
    );
  });

  it("fails on an issue the tracker does not have", () => {
    const wrong = planted("is written. barwise-hdo.", "is written. barwise-zzz.");
    expect(dropProblems(wrong, trackerIds).join("\n")).toMatch(
      /names barwise-zzz, which the tracker does not have/,
    );
  });

  it("fails on an export section with no list", () => {
    const wrong = planted(
      "**What it drops** (the export reports nothing",
      "**Drops** (the export reports nothing",
    );
    expect(dropProblems(wrong, trackerIds).join("\n")).toMatch(
      /"### NORMA XML" has no \*\*What it drops\*\* list/,
    );
  });
});

/** One option's bullet under a `### ` command heading in CLI.md, whitespace collapsed. */
function cliBullet(markdown: string, command: string, flag: string): string | undefined {
  const lines = markdown.split("\n");
  const start = lines.indexOf(`### ${command}`);
  if (start < 0) return undefined;
  for (let i = start + 1; i < lines.length && !lines[i]!.startsWith("### "); i++) {
    if (!lines[i]!.startsWith(`- \`${flag}`)) continue;
    let text = lines[i]!;
    for (let j = i + 1; j < lines.length && lines[j]!.startsWith("  "); j++) {
      text += ` ${lines[j]!.trim()}`;
    }
    return text;
  }
  return undefined;
}

describe("docs/CLI.md's copies of registry values agree with the code", () => {
  const reference = readFileSync(CLI_REFERENCE, "utf8");
  const codeSpans = (text: string | undefined): string[] =>
    [...(text ?? "").matchAll(/`([a-z]+)`/g)].map((m) => m[1]!);

  it("lists every SQL dialect for export --dialect and import sql --dialect", () => {
    for (
      const [command, flag] of [["export", "--dialect <name>"], [
        "import sql",
        "--dialect <dialect>",
      ]]
    ) {
      const bullet = cliBullet(reference, command!, flag!);
      expect(bullet, `${command} ${flag}`).toBeDefined();
      expect(codeSpans(bullet).filter((w) => w !== "ddl").sort(), `${command} ${flag}`).toEqual(
        [...SQL_DIALECTS].sort(),
      );
    }
  });

  it("lists, for import model --format, every importer that reads text", () => {
    const bullet = cliBullet(reference, "import model", "--format <");
    const listed = /--format <([^>]+)>/.exec(bullet ?? "")?.[1]?.split("|").sort();
    const textReaders = registered.filter((f) => f.importer?.parse !== undefined).map((f) => f.name)
      .sort();
    expect(listed).toEqual(textReaders);
  });

  it("gives import transcript --samples the range the command accepts", () => {
    const bullet = cliBullet(reference, "import transcript", "--samples <n>");
    expect(/\((\d+) to (\d+);/.exec(bullet ?? "")?.slice(1, 3)).toEqual([
      String(MIN_SAMPLES),
      String(MAX_SAMPLES),
    ]);
  });
});
