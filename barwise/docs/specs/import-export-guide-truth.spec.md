# The import and export guide states every registered format, and a test holds it there

Status: Draft -- no workstream implemented

Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-4hh
Touches: barwise/docs/IMPORT_EXPORT.md,
barwise/docs/CLI.md,
+barwise/packages/cli/tests/docs/importExportDocs.test.ts,
barwise/packages/cli/tests/docs/gettingStartedDocs.test.ts,
barwise/trial/loss-sets/ddl.json,
barwise/trial/loss-sets/dbt.json,
barwise/trial/loss-sets/norma.json,
barwise/trial/loss-sets/openapi.json

`docs/IMPORT_EXPORT.md` shall state the import and export capability of
every format in the `FormatDescriptor` registry, and nothing that is not
registered; shall give every registered importer and exporter a section;
shall state the DDL export's dialects and how each routes a constraint;
and shall not call the NORMA round trip nearly lossless. A test in the
CLI package shall read both the guide and the registry and fail when
they disagree.

## Principle

Explicit over implicit, applied to documentation that other artifacts
cite. The guide is the authority three trial loss sets name in their
`$comment`, so a format it omits, or a loss it does not state, becomes a
loss the trial grades as a defect, or a defect it grades as expected.
The registry is already the authority on which formats exist
(`docs/adr/connector-packages.md`); the guide should be checked against
it rather than maintained beside it by hand.

## Observed today (at main, 2026-12-11)

Read from `origin/main`: the guide's matrix
(`docs/IMPORT_EXPORT.md`, "Format matrix") against the three
registration modules (`formats/src/registration.ts`,
`dbt/src/registration.ts`, `code-analysis/src/formats/registration.ts`).

| Format       | Registry import | Registry export | Guide import | Guide export | Guide section    |
| ------------ | --------------- | --------------- | ------------ | ------------ | ---------------- |
| `ddl`        | yes             | yes             | Yes          | Yes          | both             |
| `openapi`    | yes             | yes             | Yes          | Yes          | both             |
| `dbt`        | yes             | yes             | --           | Yes          | export only      |
| `avro`       | no              | yes             | --           | Yes          | export           |
| `norma`      | yes             | yes             | Yes          | --           | import only      |
| `ossie`      | yes             | yes             | (no row)     | (no row)     | none             |
| `sql`        | yes             | no              | (no row)     | (no row)     | none             |
| `typescript` | yes             | no              | (no row)     | (no row)     | none             |
| `java`       | yes             | no              | (no row)     | (no row)     | none             |
| `kotlin`     | yes             | no              | (no row)     | (no row)     | none             |
| Transcript   | (not a format)  | (not a format)  | Yes          | --           | import, as a row |

Three of the ten registered formats are right in the matrix; five are
missing and two are wrong. The issue's audit (2026-09-24) counted four
of ten right; Ossie has been registered since.

Also observed:

- The DDL export section says "ANSI-compatible `CREATE TABLE`". The
  export takes `--dialect` with seven values
  (`core/src/sql/types.ts`, `SQL_DIALECTS`) and routes each constraint
  category to a native clause, an informational clause or a comment by a
  per-dialect profile (`core/src/mapping/dialectCapabilities.ts`).
  Neither the guide nor `docs/CLI.md`'s `export` section mentions
  `--dialect`.
- The NORMA import section rates it `high` and "nearly lossless". Two
  open trial findings contradict that for a round trip: constraints
  re-homed and definitions dropped (barwise-ro8), and the population
  sample flag dropped (barwise-oph).
- `docs/CLI.md`'s `import model` section lists `--format
  <ddl|openapi|norma|ossie>`; the command's own help derives the list
  from the registry (barwise-867) and accepts every registered importer.
- The four transcript flags the issue names (`--samples`,
  `--alternatives`, `--trail`) and export's `--domain` are documented in
  `docs/CLI.md`; the guide names none of them.
- Exporters' losses are stated only in part: the "Exports" preamble
  names what the relational exports leave unreported about keys, and
  each export section names constraints it reports. No section states
  what a round trip through that format drops.

## Scope

In scope:

- The matrix shall have one row per registered format, named as the
  registry names it, with its import and export capability and whether
  it reads or writes several files. Confidence leaves the table for
  each format's prose, where it can cite evidence.
- Every registered importer shall have a section under "Imports", and
  every registered exporter one under "Exports", each carrying a
  `**Format name**:` line with the registered name.
- Transcript import shall be described under its own heading as the
  separate `import transcript` command, outside the matrix, with the
  flags `--samples`, `--alternatives` and `--trail` named and linked to
  `docs/CLI.md`.
- The DDL export section shall state `--dialect`, its seven values, and
  each dialect's routing of primary key, foreign key, UNIQUE and CHECK.
- The NORMA import section shall replace "nearly lossless" with what is
  known: the import reads NORMA's own constructs deterministically, and
  a round trip from `.orm.yaml` loses what barwise-ro8 and barwise-oph
  name.
- Each exporter's section shall state what a round trip through it
  drops (Workstream 2).
- The three loss sets that cite the guide, and `ddl.json` and
  `dbt.json`, shall be re-derived from it (Workstream 3).

Out of scope: changing any importer or exporter; moving documentation
into `FormatDescriptor`; MCP and VS Code wording (`docs/MCP.md` carries
its own tool descriptions).

## Inventory

| Module                                      | Current state                                        | Verdict                                                     |
| ------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| `docs/IMPORT_EXPORT.md`                     | 6-row matrix, 7 sections, transcript as a format row | rewritten matrix; 6 new sections; dialect table; NORMA text |
| `docs/CLI.md`                               | `import model --format` lists 4 formats; no dialect  | names the registry as the list; `export --dialect` added    |
| `+cli/tests/docs/importExportDocs.test.ts`  | (new)                                                | the drift test                                              |
| `cli/tests/docs/gettingStartedDocs.test.ts` | checks `barwise` invocations in 9 docs               | adds `IMPORT_EXPORT.md` to that list                        |
| `trial/loss-sets/*.json`                    | derived from the old guide                           | re-derived (Workstream 3)                                   |

## Target architecture

```
cli/tests/docs/importExportDocs.test.ts
  registerStandardFormats(); registerDbtFormats(); registerCodeFormats()
  registry  = listFormats()  -> { name, import?, export? }
  guide     = read docs/IMPORT_EXPORT.md
  matrix    = rows of the table under "## Format matrix"
  sections  = `**Format name**: \`x\`` lines under "## Imports" / "## Exports"
  dialects  = rows of the table under "#### Dialects"
  expect matrix names == registry names, and each row's columns == registry
  expect sections under Imports == importers, under Exports == exporters
  expect dialect rows == SQL_DIALECTS, each cell == resolveDialectProfile(d)
```

The test reads both sides, so neither a new format nor a removed one, a
new dialect nor a changed profile, can pass without the guide changing in
the same commit. It lives in the CLI package because the CLI already
depends on all three connector packages and calls their registration
functions; `core` cannot see the connectors.

## Alternatives considered

- **A `parity.manifest.json` entry.** `check:parity` compares members
  byte for byte in three forms (whole file, one function's source, one
  JSON field) and its header says a pair needing more is a behavioral
  test instead. A markdown table and TypeScript registrations are the
  same facts in different forms. Rejected.
- **Generate the matrix from the registry.** The multi-file column and
  the per-format prose are not in the registry, and putting them there
  is a core change for a documentation fix. A generated table also
  leaves the sections unchecked, and four formats with no section at all
  is the larger part of the defect. Rejected.
- **Keep confidence in the table.** Confidence is a sentence with
  evidence, not a word; the NORMA row shows a one-word rating going
  stale while the evidence against it accumulated in the tracker.
  Rejected.

## Workstreams (each independently shippable)

### 1. Every registered format, its sections, the DDL dialects, and the test

The matrix, the six missing sections (import: `sql`, `dbt`, `ossie`,
`typescript`, `java`, `kotlin`; export: `norma`, `ossie`), transcript
under its own heading, the DDL dialect table, the NORMA confidence text,
the two `docs/CLI.md` corrections, the drift test, and
`IMPORT_EXPORT.md` added to the getting-started invocation check. The
new sections state what each format consumes or produces and how to run
it, citing the spec or `docs/CLI.md` section that has the detail; their
limitations are Workstream 2's.

### 2. What each format drops

A "What a round trip drops" paragraph in each exporter's section (ddl,
openapi, dbt, avro, norma, ossie), and limitations for the importers
Workstream 1 added, each line citing the tracker issue or spec that
shows it.

### 3. Loss sets and re-grading

Re-derive `trial/loss-sets/{ddl,dbt,norma,openapi}.json` from the
rewritten guide, and re-grade barwise-dnm, barwise-ro8, barwise-a0h and
barwise-vsp: a delta graded as an importer defect may become an export
loss the guide now states, which stays a defect of a different kind.

## API and migration impact

None in code. A reader following the old matrix to "dbt has no import"
or "NORMA has no export" now finds both. The trial's loss sets change in
Workstream 3 only.

## Open decisions (for review)

1. **Where the matrix names a format.** By its registered name in code
   (`ddl`) or by a display name (DDL (SQL)). Default: the registered name
   in the first column, since that is what `--format` takes and what the
   test compares; section headings keep their display names and carry
   the registered name in their `**Format name**:` line.
2. **One section for the three code importers or three.** Default: one
   section, "TypeScript, Java and Kotlin", with three `**Format name**:`
   lines, since the three share a pipeline and one CLI section.

## Risks and testing

- The test parses markdown. It reads only the three structures it names
  (one table under one heading, `**Format name**:` lines, one table
  under one heading) and refuses, rather than passes, when a heading or
  table is missing.
- Each check is seen failing before it lands: a matrix cell flipped, a
  section's format line removed, a dialect cell changed, and a format
  registered with no row.
- New prose can be wrong in a way no test sees. Each new section cites
  its source (a spec, a `docs/CLI.md` section or the source file), and
  each claim about behavior was run or read on `main` before it was
  written.

## Non-goals

- Fixing any loss the guide now states. Each has its own issue.
- Documenting MCP and VS Code invocation for every format; the existing
  `@barwise` examples stay, and new sections give the CLI form.
