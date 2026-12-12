# A dbt export reads back as the model that wrote it

Status: Draft -- no workstream implemented

Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-vsp
Touches: barwise/packages/dbt/src/render/renderDbt.ts,
barwise/packages/dbt/src/render/DbtExportAnnotator.ts,
barwise/packages/dbt/src/DbtExportFormat.ts,
barwise/packages/dbt/src/DbtSchemaParser.ts,
barwise/packages/dbt/src/DbtSchemaTypes.ts,
barwise/packages/dbt/src/dbtMapping/,
barwise/packages/formats/src/ddl/barwiseAnnotation.ts,
barwise/packages/formats/src/index.ts,
barwise/trial/loss-sets/dbt.json,
barwise/trial-baseline.json

`barwise export model.orm.yaml --format dbt` followed by
`barwise import dbt <dir>` gives back 2,010 differences over the 12 trial
kernels (main, 2026-12-11). About 790 of them come from two things the
exporter knows and does not write, though the importer already reads
them: definitions and value constraints. Most of the rest are names and
readings the importer has to guess from columns. The DDL round trip had
the same shape and fixed it by writing and reading its own annotations
(`ddl-round-trip-fixed-point.spec.md`, which left dbt out of scope). This
spec does the same for dbt.

## What the round trip loses today

Measured by a scratch script: each kernel's `kernel.orm.yaml` exported
to dbt, imported, and compared with `barwise diff --format json`. No
importer throws any more (barwise-bvl is fixed). The value types the
issue names as removed (`PartyId`, `TransactionId`, `RateId`) come back
now; one value type is still removed, `Icd10Code`, which comes back as
`Icd10code`. The 8 population deltas are already declared loss and are
left out of the table.

| Cause                                                                                                                                          |                                                                   Deltas | Whose defect                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | -----------------------------------------------------------------------: | -------------------------------------------------------------------------------------------- |
| Fact types come back under names, readings and role names guessed from columns (`Patient has PatientId` reads `{1} is of {0}`)                 | 455 added, 340 removed, 356 readings, 337 role names, 18 reference modes | dbt cannot say it; barwise can, in `meta` (WS4)                                              |
| Definitions: the exporter writes a `# NOTE(barwise): Definition available` comment, not `description:`, so the importer invents one            |                                          685 object types, 25 fact types | exporter (WS2); a fact type's has no dbt seat                                                |
| Value constraints: the exporter writes `# NOTE(barwise): Value constraint available ... Consider adding an accepted_values test`, not the test |                                                                      107 | exporter (WS3, open decision 1)                                                              |
| Subtypes and objectification, and what hangs on them: subtype facts, their exclusive and exhaustive constraints, preferred identifiers         |     50 subtype facts, 32 objectification, 17 constraints, 68 identifiers | declared loss today; WS4 carries what it can                                                 |
| Aliases and source context (69); model headers (9)                                                                                             |                                                                       78 | aliases and source context are declared loss for DDL, not for dbt; model headers for neither |
| Data types dbt has no name for (`money`, `auto_counter`, `other`) and a decimal's precision                                                    |                                                                       25 | declared loss in the DDL set, not the dbt set                                                |

The trial's dbt loss set (`trial/loss-sets/dbt.json`) still matches on
element type and change kind only. The DDL set learned change-level
entries in its workstream 3, so a modified object type whose only change
is its aliases stops counting as a finding; the dbt set never did.

## Principle

**Explicit over implicit.** What the exporter writes, the importer should
read. A barwise-written dbt project is the one dbt input whose meaning is
known exactly, and dbt has native seats for most of it: `description:`
for definitions, an `accepted_values` test for a value constraint, and
`meta:` for anything else a tool wants to carry. Guessing names from
columns is right for somebody else's project and wrong for ours.

**Composability.** The DDL annotation payload (`barwiseAnnotation.ts` in
`@barwise/formats`) already describes an entity table, a column's fact
type, readings and role names, and a relationship table, in a form that
"says nothing about DDL". `@barwise/dbt` depends on `@barwise/formats`, so
the dbt export can write the same objects under `meta.barwise`, and the
dbt import can read them with the same types. One payload, two carriers.

## Requirements

- **R1. The grader sees what changed.** When a round-trip delta's only
  changes are ones dbt cannot carry and barwise does not write (aliases,
  source context, notes, a data type dbt has no name for, a decimal's
  default precision), the trial's dbt grader shall count it as declared
  loss. The dbt loss set gains the DDL set's change-level entries that
  apply to dbt, and the `auto_counter` to `integer` type change.
- **R2. Definitions are written where dbt keeps them.** When an entity
  type has a definition, the dbt export shall write it as that model's
  `description:`; when a value type behind a column has one, as that
  column's `description:`. The `Definition available` NOTE is then not
  written for that element. The importer already reads both.
- **R3. Value constraints are written as tests.** When a column's value
  type has an enumerated value constraint, the dbt export shall write an
  `accepted_values` test on that column (open decision 1). The importer
  already reads it.
- **R4. Barwise reads its own metadata.** When the export is annotated,
  each model and column shall carry `meta: { barwise: <payload> }`, where
  the payload is the object the DDL export writes on its `-- barwise:v1`
  line for the same table or column. When the import finds it, the
  importer shall build the entity, fact type, readings and role names it
  names instead of guessing them, as the DDL importer does. Without it
  (`--no-annotate`, or another tool's project), the import guesses as it
  does today.

## Scope

In scope: the dbt renderer and annotator (R2 to R4), the dbt importer
(R4), the dbt loss set and the trial rows under barwise-vsp (R1).

Out of scope:

- Subtypes and objectification beyond what the R4 payload already
  carries for DDL. Whatever DDL's payload restores, dbt's will; the rest
  stays declared loss.
- The preferred-identifier convention (barwise-fly), as in the DDL spec.
- The `Icd10Code` / `Icd10code` casing (filed separately if WS4 does not
  fix it, since it is a naming question, not a carrier question).

## Inventory

| Module                                 | Current state                                               | Verdict                                                              |
| -------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| `dbt/src/render/renderDbt.ts`          | writes columns, `not_null`, `unique`, `relationships`       | writes `description:`, `accepted_values` (WS2, WS3)                  |
| `dbt/src/render/DbtExportAnnotator.ts` | writes the definition and value-constraint NOTEs            | stops writing NOTEs the YAML now states; writes `meta.barwise` (WS4) |
| `dbt/src/DbtSchemaParser.ts`           | reads `description`, `accepted_values`; ignores `meta`      | reads `meta.barwise` (WS4)                                           |
| `dbt/src/dbtMapping/`                  | guesses names, readings and role names from columns         | prefers the payload when present (WS4)                               |
| `formats/src/ddl/barwiseAnnotation.ts` | builds and parses the payload, renders it as a comment line | exports the payload builder and types for dbt (WS4)                  |
| `trial/loss-sets/dbt.json`             | element type and kind only                                  | change-level entries (WS1)                                           |

The DDL importer and exporter are not touched: WS4 only exports from
`barwiseAnnotation.ts` what is already there.

## Alternatives considered

- **Declare names, readings and definitions as dbt loss.** Much less
  work, and it leaves 1,500 deltas as permanent loss for a project whose
  intent barwise wrote itself. Rejected for DDL by the owner on
  2026-09-27; the same reasoning holds.
- **Write the payload as a YAML comment, as DDL does.** dbt drops
  comments when it parses a project, and other tools that rewrite
  `schema.yml` drop them too. `meta` is dbt's documented seat for tool
  data and survives `dbt parse` into the manifest.
- **A dbt-specific payload.** It would duplicate the DDL one field for
  field, and the two would drift. `must-agree-copies` asks for one owner.

## Workstreams (each independently shippable)

### 1. Honest grading (trial)

The dbt loss set gains change-level entries for aliases, source context,
notes, `money` and `other` to their written types, `auto_counter` to
`integer`, and the decimal default precision, copied from the DDL set
where they apply. The trial rows under barwise-vsp are re-measured and
keep only real losses. First because it costs nothing and shows what the
later workstreams actually move.

### 2. Definitions as descriptions (dbt export)

R2. Regenerates the dbt goldens and examples. Expected to remove the 685
object type definition deltas: the importer makes a column's description
its value type's definition. A fact type's definition has no dbt seat;
it rides in the WS4 payload where the DDL payload carries one, and is
declared loss otherwise.

### 3. Value constraints as accepted_values (dbt export)

R3. Regenerates the dbt goldens. Expected to remove the 107 value
constraint deltas. Waits on open decision 1.

### 4. Read our own metadata (formats exports, dbt export and import) (provisional: not yet grounded)

R4. The largest piece. The DDL importer's reading of the payload is
interleaved with its DDL parsing; whether the dbt importer can reuse a
neutral part of it, or needs its own reader over the same types, is the
first thing to ground. Expected to remove most of the 1,506 name,
reading and role-name deltas.

## API and migration impact

- dbt projects barwise exports change: models and columns gain
  `description:`, columns gain `accepted_values` tests, and annotated
  exports gain `meta.barwise`. A user who regenerates over a project they
  edited sees those lines in their diff.
- `@barwise/formats` exports the payload builder and types it already
  has. No other public API changes.

## Open decisions (for review)

- **1. Write `accepted_values` as a real test?** It is a data test, so a
  warehouse whose data breaks the constraint fails `dbt test`, where
  today it does not. The exporter already writes `not_null`, `unique`
  and `relationships` tests from the model's constraints, and DDL writes
  the same constraint as an enforced `CHECK`. Recommended: write it.
  The alternative is to carry the values only in `meta.barwise`, which
  round-trips without changing what `dbt test` checks.
- **2. `meta.barwise` with `--no-annotate`?** The DDL payload is a
  comment, so `--no-annotate` drops it with the rest. `meta` is data, not
  a comment. Recommended: follow DDL and write it only when annotating,
  so `--no-annotate` still means "no barwise-specific content".
  `description:` and `accepted_values` are dbt content and are written
  either way.

## Risks and testing

- Each workstream regenerates the dbt goldens; the characterization
  tests in `@barwise/cli` pin the new output.
- A dbt round-trip test over the trial kernels and the examples, in the
  style of the DDL one, pins the payload: fails when a kernel's round
  trip gains a delta outside the dbt loss set.
- The parity tests between the DDL and dbt importers
  (`compositeKeyParity`, `uniquenessParity`) import a hand-written
  project with no `meta`, so they keep testing the guessing path.

## Non-goals

- No change to how somebody else's dbt project is read.
- No new dbt features beyond the three seats named above.
