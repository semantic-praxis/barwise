# The import and export guide states what the registry holds, and what each export drops

Status: Accepted -- workstreams 1 and 2 implemented 2026-12-11; workstream 3 not started

Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-4hh
Touches: barwise/docs/IMPORT_EXPORT.md, barwise/docs/NORMA_VS_ORM_YAML.md,
barwise/docs/CLI.md,
+barwise/packages/cli/tests/docs/importExportDocs.test.ts,
barwise/packages/cli/tests/docs/gettingStartedDocs.test.ts,
barwise/trial/loss-sets/ddl.json, barwise/trial/loss-sets/norma.json,
barwise/trial/loss-sets/openapi.json, barwise/trial/loss-sets/dbt.json,
.beads/issues.jsonl
Plan-reviewed: be904389 (code-review, pr-review)

## Principle

`docs/IMPORT_EXPORT.md` restates facts the `FormatDescriptor` registry
owns -- which formats exist, and which of them import and which export
-- with no check that the two agree. That is a copy that must agree with
other code and has nothing holding it to it (root `CLAUDE.md`, "A copy
that must agree with other code carries a check";
`docs/adr/must-agree-copies.md`), and it has drifted the way such copies
do. It is also an unknown unknown in the sense the root `CLAUDE.md`
names: two of the trial's loss sets (`norma.json`, `openapi.json`) cite
this doc as their authority, and nothing told the trial the doc described
half of what an export loses.

The resolution: the guide lists exactly the registered formats, a drift
test fails when the guide and the registry disagree, and each export
section says what that export drops.

## Is the issue still true on main? (resolved: yes, four of five points)

barwise-4hh was filed on 2026-09-24. The guide has had nine commits since
(the latest `14893994`, PR #842), so each point was rechecked against
`origin/main` at `3412b424` on 2026-12-11.

| Point in barwise-4hh                                    | On main today                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Matrix wrong in two rows, missing four               | Still wrong, and now missing five. Registry: `ddl`, `openapi`, `dbt`, `norma` and `ossie` import and export; `avro` exports; `sql`, `typescript`, `java` and `kotlin` import. The matrix says dbt has no import and NORMA no export, lists Transcript, which is not registered, and omits `sql`, `ossie`, `typescript`, `java` and `kotlin`. |
| 2. Only importer limitations are documented             | Partly fixed. The Exports preamble now says DDL, OpenAPI, Avro, dbt and Ossie report the constraints they cannot carry, and what Avro, OpenAPI and dbt keep of keys. No export section has a list of what it drops; NORMA and Ossie have no export section at all.                                                                           |
| 3. `--dialect` and its seven dialects are absent        | Still absent. The guide says "per dialect" once and names ANSI only as the output's style, and documents none of `ansi`, `snowflake`, `bigquery`, `postgres`, `mysql`, `redshift`, `databricks` as `--dialect` values.                                                                                                                       |
| 4. `--samples`, `--alternatives`, `--trail`, `--domain` | Still absent from the guide. The first three are `import transcript` options; `--domain` is an `export` option. `--surrogate-keys`, added since, is absent too.                                                                                                                                                                              |
| 5. NORMA rated `high` and "nearly lossless"             | Still so. barwise-ro8 (subset, exclusion and external uniqueness re-homed, definitions dropped) and barwise-oph (population sample flag dropped) are both open. The other way round, the NORMA Limitations still say value ranges are not imported (barwise-5t9.1), which was fixed and closed.                                              |

## Should the matrix be generated from the registry? (resolved: no; checked instead)

No. Generation would need the matrix's prose columns, and the Transcript
section, in the registry, which is a core change for a docs fix -- the
reason barwise-4hh's design note gives, and still true: `FormatDescriptor`
(`core/src/format/types.ts`) carries `name`, `description`, `extension`,
`surrogateKeys`, `importer` and `exporter`, and nothing about confidence
or what a format drops. A drift test reads both sides instead: it
enumerates `formatRegistry` after the three registration calls the CLI
already makes, parses the guide's matrix, and compares. A
`parity.manifest.json` entry cannot do this; `check:parity` compares
files, functions or JSON fields byte for byte, and a markdown table and
TypeScript registrations are the same facts in different forms.

## Scope

In scope:

- When a format is registered, the guide's matrix shall have exactly one
  row for it, naming it by its registry `name` in a code span, with its
  import and export capability as the registry has them; and the guide
  shall have a section for it under Imports if it has an importer and
  under Exports if it has an exporter.
- When the matrix names a format that is not registered, or a section
  heading names one, the drift test shall fail naming it; and when a
  section under Imports names a format with no importer, or one under
  Exports a format with no exporter, it shall fail naming that section.
- Transcript extraction shall be described under its own heading outside
  the matrix, as the `import transcript` command, since it is not a
  registered format.
- Each export section shall have a "What it drops" list, written from the
  exporter's code and its constraint report, not from the importer's
  limitations.
- The DDL export section shall document `--dialect` with all seven
  dialects, and for each whether PRIMARY KEY, FOREIGN KEY, UNIQUE and
  CHECK are written as native clauses, as informational clauses (written,
  not enforced), or not at all (a comment).
- The SQL import section shall document `barwise import sql --dialect`,
  which reads the same seven dialects.
- The guide shall document `--domain` and `--surrogate-keys` for export,
  `--infer-references` for `import model` and `import sql` (the code
  importers do not take it),
  and `--samples`, `--alternatives` and `--trail` for `import transcript`,
  each as a `barwise ...` code span that `gettingStartedDocs.test.ts`
  checks against the live command.
- The NORMA sections shall drop "nearly lossless" and the matrix's `high`
  rating, and name barwise-ro8 (constraints re-homed, definitions
  dropped) and barwise-oph (sample flag dropped) as what a round trip
  loses today. The importer still reports `high` on every import
  (`NormaImportFormat.ts`); the import section shall say that this rates
  how directly NORMA's vocabulary maps, not round-trip fidelity.
- `NORMA_VS_ORM_YAML.md`'s "Round-trip status" calls RT-A
  (model to NORMA to model) lossless, and the same page says so in four
  other places: its introduction ("round-trips without semantic loss"),
  the coverage matrix's Round-trip cells for exclusion, subset and
  equality, uniqueness and sample populations, the sentence after the
  matrix ("all round-trip"), and "Sample populations" ("now
  round-trip"). Each shall name barwise-ro8 or barwise-oph as the
  exception, so the guide does not link to a page that contradicts it.
- The NORMA import section shall drop the value-range limitation, since
  barwise-5t9.1 is closed, after an import of a NORMA file with a range
  confirms the range comes back.

Out of scope:

- Fixing any importer or exporter. The guide describes the code as it is;
  a drop it records is a finding, not a fix.
- A check that each "What it drops" list is complete. Completeness is not
  mechanically checkable from the registry. The trial's round trips check
  the `ddl`, `openapi`, `dbt` and `norma` lists indirectly, through
  their loss sets (workstream 3). Nothing checks the `avro` list (Avro
  has no importer, so no round trip) or the `ossie` list (no loss set
  and no trial step); workstream 2 files an issue for an Ossie round trip.

## Inventory

| Area                                        | Current state                                                                                                                                      | Verdict                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `barwise/docs/IMPORT_EXPORT.md`, matrix     | 6 rows; 3 right                                                                                                                                    | rewritten to the 10 registered formats; Confidence and Multi-file columns removed               |
| `IMPORT_EXPORT.md`, Exports                 | sections for DDL, OpenAPI, dbt, Avro                                                                                                               | NORMA and Ossie added; each section gains "What it drops"                                       |
| `IMPORT_EXPORT.md`, Imports                 | sections for DDL, OpenAPI, NORMA, Transcript                                                                                                       | SQL, dbt, Ossie and the code importers added; Transcript moves out of the list                  |
| `cli/tests/docs/importExportDocs.test.ts`   | does not exist                                                                                                                                     | new: the drift test                                                                             |
| `cli/tests/docs/gettingStartedDocs.test.ts` | scans nine docs for `barwise` commands and flags; not this guide                                                                                   | adds `barwise/docs/IMPORT_EXPORT.md` to its list                                                |
| `trial/loss-sets/{norma,openapi}.json`      | `$comment` cites this guide; norma's calls the importer nearly lossless and allows `population modified`, the delta barwise-oph tracks as a defect | re-derived from the rewritten guide; norma's `population modified` entry removed (workstream 3) |
| `trial/loss-sets/{ddl,dbt}.json`            | `$comment` cites specs and code, not this guide                                                                                                    | `$comment` keeps its authorities; `allowed` checked against the guide                           |
| `barwise/docs/NORMA_VS_ORM_YAML.md`         | field-level NORMA comparison; its round-trip status calls RT-A lossless                                                                            | the five round-trip claims name the open issues; the rest untouched                             |
| `FormatDescriptor` (core)                   | no prose fields                                                                                                                                    | untouched (see the resolved question above)                                                     |

`docs/CLI.md` documents every command's options already; the guide links
to it for the full list and documents only the options that change what
crosses the format boundary.

## Target architecture

```
formatRegistry (core) <-- registerStandardFormats()  (formats)
                      <-- registerDbtFormats()       (dbt)
                      <-- registerCodeFormats()      (code-analysis)
        |
        | enumerated by
        v
cli/tests/docs/importExportDocs.test.ts
        |  parses
        v
docs/IMPORT_EXPORT.md
  ## Format matrix       one row per registered `name`: import, export
  ## Exports  ### <Format> ... "What it drops"        one per exporter
  ## Imports  ### <Format> ... limitations             one per importer
  ## Transcript extraction (`barwise import transcript`)   not a format
        |
        | cited by $comment, compared against by round trips
        v
trial/loss-sets/{ddl,norma,openapi,dbt}.json
```

The test owns the mapping from a heading to a registry `name` as one
table in the test (for example `### DDL (SQL)` to `ddl`); a heading the
table does not know fails the test, so a new section cannot silently
escape it.

## Alternatives considered

- **Generate the matrix.** Rejected above: it moves prose into core.
- **Pin the expected format list inside the test.** The MCP and VS Code
  tool lists are pinned this way, by `toEqual` tests (root `CLAUDE.md`);
  `check:capability-matrix` reads both sides, which is the precedent
  this spec follows. Pinning would need the list
  edited by hand on every registration, and it checks the doc against
  the test rather than against the registry, so a format registered and
  not documented would pass. Reading the registry catches exactly that.
- **Keep the Confidence column, sourced from the importers.** Each import
  does report a confidence, but per run, not per format: the DDL importer
  reports `medium` for one input and `low` for another. A per-format word
  in a table is the claim point 5 found wrong. Confidence moves to each
  import section, as prose that cites what it rests on.

## Workstreams (shippable in order: 1, then 2, then 3)

### 1. The matrix and the sections match the registry, and a test keeps them so

Rewrite the matrix to the ten registered formats, with `name` in a code
span and Import and Export columns only. Add the missing sections: NORMA and Ossie under Exports;
SQL, dbt and Ossie under Imports, plus TypeScript, and one section for
Java and Kotlin. Move Transcript
to its own heading. Replace the NORMA `high` and "nearly lossless" with
prose citing barwise-ro8 and barwise-oph, in the guide and in
the five round-trip claims in `NORMA_VS_ORM_YAML.md`. Drop the NORMA value-range limitation once a NORMA import with a
range is confirmed to keep it. Add `importExportDocs.test.ts`
and add the guide to `gettingStartedDocs.test.ts`.

First because the test is the mechanism that keeps every later edit
honest, and it fails against today's guide, so it cannot land before the
rewrite of the matrix. Every import section opens with an **Input**
line (a file, a directory, or a file or a directory) and every export
section with an **Output** line (one file, or several). New sections in this
workstream say what the format reads and writes and point to its spec; their "What it drops"
lists come in workstream 2.

Acceptance: the drift test passes, and each of these planted changes to
the guide fails it, naming the format (or, for an unknown heading, the
heading): a row removed (`avro`); a row added
for a name not registered; a capability cell flipped (`dbt` Import set to
`--`); a section removed (Exports, `### Ossie`); a section filed under
the wrong direction (`### Avro` under Imports); a heading the test does
not know; the `dbt` import section's Input line changed to "a file"
(the test reads an import's Input from the importer: "a directory" when
`inputKind` is `directory`, "a file or a directory" when it is text and
the importer also has `parseAsync`, as `sql` does, and "a file"
otherwise). Neither NORMA passage claims a lossless round trip, and the
PR names the test or the import that showed a NORMA value range comes
back before the guide's value-range limitation is removed. `gettingStartedDocs.test.ts` passes with the guide in its list.

### 2. Each export says what it drops; the options are documented

For each exporter (`ddl`, `openapi`, `dbt`, `avro`, `norma`, `ossie`),
a "What it drops" list, read from the exporter's code and from what its
constraint report names (NORMA's exporter has no report; its list comes
from the code and from barwise-ro8 and barwise-oph), with each entry checked by exporting an example
and reading the output. The DDL section gains a table of the seven
dialects: for each, whether PRIMARY KEY, FOREIGN KEY, UNIQUE and CHECK are
native, informational or absent. The drift test gains a check that reads
both sides of that table too: its rows equal `SQL_DIALECTS`
(`@barwise/core/sql`), and every cell equals the matching field of
`resolveDialectProfile(name)` (`@barwise/core/mapping`, the exported
reader of `DIALECT_PROFILES`). File an issue for an Ossie round trip and
loss set, since nothing else will check the Ossie list. Document
`--dialect` (export, and `barwise import sql --dialect`), `--domain`,
`--surrogate-keys`, `--infer-references`, `--samples`, `--alternatives`
and `--trail` as `barwise ...` spans. Each "What it drops" entry either
names the open issue that tracks fixing it or says it is a format limit
(resolved decision 3).

Acceptance: every exporter section has a "What it drops" list, and every
entry names an open issue or says "format limit"; an issue for an Ossie
round trip and loss set is filed; the
dialect check fails on a planted wrong cell (snowflake's UNIQUE set to
native) and on a dialect missing from the table; every option this
workstream documents is a `barwise ...` span that
`gettingStartedDocs.test.ts` resolves.

### 3. The trial's loss sets are re-derived from the guide (provisional: not yet grounded)

Check each loss set's `allowed` list against the rewritten guide, and
re-grade barwise-dnm, barwise-ro8, barwise-a0h and barwise-vsp. One rule
governs what may enter `allowed`: a drop an open issue tracks is never
allowed, so the round trip keeps reporting it until the issue closes; any
other drop the guide records as one the format cannot carry (Avro has no
keys; OpenAPI has no seat for a population) is. The open issue wins when
both could be said, as for barwise-oph, whose cause is that NORMA has no
seat for the sample flag: the issue asks for a fix (a NORMA extension
element), so it is a defect until someone closes it as a limit. That
removes `norma.json`'s `population modified` entry, which today
allows the barwise-oph delta, and its `$comment` stops naming value
ranges (barwise-5t9.1, now fixed) as a loss. The guide must mark the two kinds apart, so this workstream
cannot be grounded until workstream 2's lists carry that mark
(resolved decision 3). `norma.json` and `openapi.json` cite the guide
in their `$comment`; `ddl.json` and `dbt.json` keep the specs and code
they cite, and gain a guide reference only where an entry rests on it.
A delta the guide now records as a format limit is reclassified, and its
issue says so.

Provisional because the re-grade depends on what workstream 2 finds:
some deltas may move from "importer defect" to "documented export
loss", and the issue text changes with them. Ground it after workstream 2
lands.

## API and migration impact

- No package API changes. The drift test imports the three registration
  functions (`registerStandardFormats`, `registerDbtFormats`,
  `registerCodeFormats`), and from workstream 2 `SQL_DIALECTS`
  (`@barwise/core/sql`) and `resolveDialectProfile`
  (`@barwise/core/mapping`), all already exported.
- Only `cli` gains a test file. No downstream package is affected.

## Open decisions (for review)

All three were resolved on 2026-12-11, taking the simpler structure or
the recommended default, under the owner's instruction to proceed
without waiting on him; any can be reversed in review of the workstream
it shapes.

- **Do the code importers share one section or get three?** (resolved:
  two) Java and Kotlin share their extraction
  (`context/JvmContextAssembler.ts` and `buildModelFromJvmContext` in
  `formats/jvmModelBuilder.ts`), so they share one section, "Java and
  Kotlin", which the test's heading table maps to both names. TypeScript
  has its own context assembler and model builder, so it gets its own
  section, though all three collect validations and state transitions.
  One section for all three would attribute one language's limits to
  the others; three would copy the JVM text twice.
- **Does Multi-file stay a column?** (resolved: no) It is not in the
  registry as a column, and an unchecked column in a checked table is
  the drift this spec removes. Its import half is readable from each
  registered importer (`inputKind`, and whether it has `parseAsync`), so
  it moves to each import section's Input
  line, which the drift test checks. Its export half is not: what an
  export writes is known only by running it, so each export section's
  Output line states it and is not checked. Keeping the column and
  saying in the test's header that it is unchecked was the alternative.
- **Where does a drop the guide records point?** (resolved: the
  recommended default) To the open
  issue that tracks fixing it, where there is one, so a reader can tell a
  format limit (Avro has no keys) from a defect (barwise-ro8). Workstream
  3's rule depends on this mark: only a format limit may enter a loss set.

## Risks and testing

- The drift test is the guard for workstream 1; the mutation check is to
  delete one matrix row and add one unregistered row, and see each fail.
- Workstream 2's "What it drops" lists are prose and can be wrong in ways
  no test sees. Each entry is checked by exporting an example that holds
  the element and reading the output, and the PR lists which example
  backed which entry.
- Workstream 3 changes what the trial counts as a finding. It lands as
  its own PR so its effect on the trial's grades can be reviewed alone,
  and the rule that an open defect never enters a loss set keeps it from
  hiding a regression.

## Non-goals

- No change to any importer or exporter.
- No new registry fields.
- No rewrite of `docs/CLI.md` or `NORMA_VS_ORM_YAML.md` beyond the
  round-trip claims named in Scope.

## Implementation notes

Workstream 1, 2026-12-11:

- The drift test checks the planted changes in Acceptance as test cases
  that edit the guide in memory, so they stay checked after the PR; it
  also fails when it can read no matrix at all, which is what the old
  guide's five-column table gave it.
- Adding the guide to `gettingStartedDocs.test.ts` found a stale command
  in the Lineage section: `barwise lineage` and `barwise impact`, where
  the CLI has `barwise lineage status` and `barwise lineage impact`.
  Fixed.
- The value-range limitation is removed on the strength of
  `NormaToOrmMapper.test.ts` ("maps value types with value ranges",
  one range with no upper bound and one with an exclusive upper bound).
- The NORMA import Limitations also said diagram layout is not preserved.
  The importer reads each NORMA diagram into a saved layout
  (`norma/mapping/diagrams.ts`, `NormaDiagramScope.test.ts`), so the
  guide now says positions come in and shape sizes and styling do not.
  `NormaExportFormat.ts` and `NormaXmlSerializer.ts` still say in their
  header comments that the export is semantic-only with no geometry; that
  predates norma-export workstream 2 and is left for a code change
  (barwise-xfh).
- `NORMA_VS_ORM_YAML.md` made the round-trip claim in two more places
  than the five Scope names: the opening of "Fidelity to the ORM 2
  standard" and the closing line of "When to use which". Both now name
  the open losses. RT-B now says the losses were found on RT-A and are
  unchecked on RT-B.
- The drift test also fails on a second section for one format and on a
  matrix cell other than Yes or --, from the code review.

Workstream 2, 2026-12-11:

- Each "What it drops" list was read from the exporter's code and
  checked by exporting probe models (a model with a ring, frequency,
  exclusion, subset, a constraint over subtypes, deontic constraints,
  derived fact types, a unary, an objectification, a range, a note, an
  alias and populations; a fact type between two value types; learn's
  order-fulfillment step-08; the domains of a multi-domain example, since removed; and for NORMA
  an export, re-import and diff of all twelve trial kernels).
- Drops that were neither a format limit nor tracked became issues, so
  every entry can name one: barwise-l9o (deontic written as enforced, all
  four relational exports), barwise-hyw (a fact type between two value
  types dropped by the mapping), barwise-dqx (no rows for absorbed fact
  types in DDL and dbt), barwise-f4e (OpenAPI and Avro drop what their
  formats can carry), barwise-s0g (DDL and dbt drop readings, notes,
  aliases and the model name), barwise-hdo (no dbt test for a value
  constraint), barwise-uq9 (NORMA drops aliases, formality, a subtype's
  defining rule and the model header), and barwise-pl9 (the Ossie round
  trip and loss set this workstream was to file). barwise-vbt is
  unrelated to the lists: `import model` on a directory path fails with
  EISDIR before it can refuse a directory format, found while checking
  the new CLI.md line.
- The drift test now also requires every export section to have a list
  whose entries each say "format limit" or name an issue the tracker has.
  It does not require the issue to be open: closing an issue is a
  tracker-only change (`check:tracker-closes`), so an open-issue check
  would make every such close fail a CLI test.
- barwise-ro8's constraint half did not reproduce: C02, the kernel the
  issue names, now round-trips through NORMA with no constraint change,
  and no other kernel showed one. Its definition half still holds, so
  the guide cites ro8 for definitions only in the new list and leaves
  the Round trip paragraph to workstream 3's re-grade.
- The NORMA export writes diagram positions (writeDiagrams); the guide's
  section already said so, and the stale code comment is barwise-xfh.
- Scope said `docs/CLI.md` already documented every option. It did not:
  `export` had no `--dialect`, and `import transcript` had none of
  `--samples`, `--alternatives` and `--trail`. All four are added
  there too, and `import model --format` now lists `sql`.
- The shared export options were documented as read by every export.
  Ossie reads none of them and runs no validation, NORMA reads only
  `--strict`, and only DDL and dbt read `--no-examples`; the guide now
  says which export reads each.
- From the code review: the CLI.md lines this workstream added copy
  registry values (the dialects for `export --dialect` and
  `import sql --dialect`, the text importers for `import model --format`,
  the `--samples` range), so the drift test reads them against
  `SQL_DIALECTS`, the importers with `parse`, and `MIN_SAMPLES` and
  `MAX_SAMPLES`. The drops check now also reads issue ids in a list's
  lead-in, ends a list at its first blank line, and accepts "Format
  limit" only at the start of a sentence. The NORMA `uuid` entry cites
  barwise-ro8 because PR #1060, which fixes it, tracks it there.
