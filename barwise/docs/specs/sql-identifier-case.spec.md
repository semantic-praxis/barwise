# Column names in a DDL import compare the way SQL compares them

Status: Implemented -- workstream 1 (see Implementation notes); workstreams 2 and 3 not started
Created: 2026-10-09
Last-updated: 2026-12-11
Tracking: barwise-yvx (and barwise-sl4, which workstream 1 closes)
Plan-reviewed: f3a53c38 (code-review, pr-review)
Touches: barwise/packages/formats/src/ddl/DdlImportFormat.ts,
barwise/packages/formats/tests/compositeForeignKey.test.ts,
barwise/packages/formats/tests/referenceInference.test.ts,
+barwise/packages/formats/tests/ddlConstraintColumnCase.test.ts

In one sentence: a table's constraints name its columns in the columns'
own spelling once the table is parsed, and every place the DDL importer
still asks "is this the same column?" goes through one comparator, which
ignores case for unquoted names and respects it when both names are
quoted.

## Principle

**Define errors out of existence, by solving the comparison once.** SQL
folds the case of an unquoted identifier and keeps the case of a quoted
one. The importer currently answers "same column?" in about fifteen
places, each choosing for itself, and they disagree:

- **Exact comparison** (`fk.columns.includes(column.name)`, the
  composite-key reading, `foreignKeysOfKey`): an unquoted `site_id`
  column and `FOREIGN KEY (SITE_ID)` are treated as different columns,
  so a declared foreign key is dropped with no warning. This is
  barwise-sl4, and it happens on main with no flag.
- **Case-folded comparison** (the subtype rule from #623 and #625,
  reference inference from #628, CHECK matching, `columnKey` for
  annotations): a quoted `"subject_id"` and a quoted `"SUBJECT_ID"`,
  which are two different columns in every dialect, are treated as one.
  That is the Copilot thread on #625, which was deferred to this spec.

Both are the same defect. `unquote` and `identifierList` in
`sqlIdentifiers.ts` drop the quotes at parse time, so no later step can
know which rule applies. Each fix since #623 has patched one comparison
site, and the next review found another. Change amplification is the
cost: one decision, edited in fifteen places.

## Should a quoted name ever match an unquoted one? (resolved: yes, ignoring case)

Whether `"subject_id"` matches a bare `SUBJECT_ID` depends on the
dialect. PostgreSQL folds unquoted names to lower case, so it matches.
Oracle and DB2 fold to upper case, so it does not, but `"SUBJECT_ID"`
does. The importer has no dialect: one parser reads the fourteen trial
dialects. So when one name is quoted and the other is not, the
comparator ignores case. That gives the right answer under both folding
directions for every name a real schema writes in a single case. It
gives a wrong match only when a table holds two quoted columns that
differ only in case and an unquoted reference to one of them. In that
case the reference is ambiguous, and the importer warns instead of
choosing.

## Scope

In scope:

- When two column names are both unquoted, the system shall treat them
  as the same column if they are equal ignoring case.
- When two column names are both quoted, the system shall treat them as
  the same column only if they are exactly equal.
- When one column name is quoted and the other is not, the system shall
  treat them as the same column if they are equal ignoring case.
- When an unquoted reference in a constraint (a PRIMARY KEY, UNIQUE or
  FOREIGN KEY column list, or a REFERENCES target) matches more than one
  column of its table, the system shall warn naming the table and the
  reference, and import the constraint against none of them.
- When a table has two columns whose names produce the same value type
  name (`"subject_id"` and `"SUBJECT_ID"` both become `SubjectId`), the
  system shall warn naming both columns.

Out of scope:

- **Table names.** `tableKey` and `bareName` fold table names the same
  way, with the same theoretical defect. No schema in the tests or the
  trial has two tables whose names differ only in case, and reference
  inference's dot rule (kept as is by the owner on 2026-10-09) already
  depends on that folding. A separate issue if a real schema needs it.
- **The dbt importer.** It reads column names from `schema.yml` and
  compiled SQL with its own rules, in `@barwise/dbt`. It is a separate
  package with its own I/O (CLAUDE.md, connector convention), so it is
  not changed here.
- **Exports.** The DDL exporter writes the names it is given; nothing
  here changes what it emits.

## Inventory

| Site (in `packages/formats/src/ddl/`)                                           | Compares today       | Verdict                         |
| ------------------------------------------------------------------------------- | -------------------- | ------------------------------- |
| `sqlIdentifiers.ts` `unquote`, `identifierList`                                 | drops quotedness     | WS2: keeps it                   |
| `DdlImportFormat.ts` `parse`, the column step (`fk.columns.includes(...)`)      | exact                | WS1: respelled (fixes sl4)      |
| `DdlImportFormat.ts` `compositeReading`, `foreignKeysOfKey`                     | exact                | WS1: respelled                  |
| `DdlImportFormat.ts` `createForeignKeyFactType`, `createColumnFactType`         | exact                | WS1: respelled                  |
| `DdlImportFormat.ts` `createKeyIdentifier`, `guessedRelationship`               | exact                | WS1: respelled                  |
| `DdlImportFormat.ts` `parse`, the composite-key cycle walk                      | exact                | WS1: respelled                  |
| `DdlImportFormat.ts` `buildRelationship`, annotation role columns               | exact                | WS1: respelled, see below       |
| `DdlImportFormat.ts` `parse`, `sameColumns(identifiedBy, primaryKey)`           | exact                | WS1: respelled, see below       |
| `DdlImportFormat.ts` `parse`, a supertype link's columns in the key             | exact                | WS1: respelled, see below       |
| `DdlImportFormat.ts` `subtypeReading`                                           | folded               | WS2: comparator                 |
| `DdlImportFormat.ts` `inferReferences` local `same`                             | folded               | WS2: comparator, local removed  |
| `DdlImportFormat.ts` `parseTableDefinition` CHECK join, `parseColumnDefinition` | folded               | WS2: comparator                 |
| `DdlImportFormat.ts` `parse`, the subtype-link skip and `importSupertypes`      | folded               | WS2: comparator                 |
| `barwiseAnnotation.ts` `columnKey`                                              | folded               | unchanged: barwise writes these |
| `DdlImportFormat.ts` `toPascalCase` for value type names                        | folds, can collide   | WS3: warns on a collision       |
| `nameMatching.ts` `bareName`, `headNoun`                                        | folded (table names) | unchanged: table names          |

"Respelled" means the site is left as it is: WS1 gives the constraint
columns it compares the column definition's spelling before it runs, so
its exact comparison is the right one. The exact sites compare a table's
constraint columns with that table's own column names, or with names
from a barwise annotation on the table. The folded sites compare across
tables, or against a CHECK's text, which no per-table respelling
reaches.

The three annotation rows compare with names barwise's own exporter
wrote, and it spells a column the same in its definition, its
constraints and its annotation. Respelling therefore changes nothing for
an exported file. A hand-edited annotation that spells a column in
another case than its definition can read differently: its role columns
already named no column under `buildRelationship`'s own check, but an
`identifiedBy` that matched a key spelled like it no longer does. Such
an annotation is outside what the importer reads annotations for, which
is barwise's own output, so WS1 neither guards nor tests it.

`columnKey` stays folded on purpose. Annotations are written by
barwise's own exporter, which never emits two columns that differ only
in case, so there is nothing for it to tell apart.

## Target architecture

```ts
// sqlIdentifiers.ts: the parser keeps whether a name was quoted.
export interface SqlName {
  /** The name without its quotes, as written. */
  readonly text: string;
  readonly quoted: boolean;
}

// nameMatching.ts: the one place "same column?" is answered.
export function sameColumn(a: SqlName, b: SqlName): boolean {
  if (a.quoted && b.quoted) return a.text === b.text;
  return a.text.toLowerCase() === b.text.toLowerCase();
}
```

`ParsedColumn.name`, `ParsedTable.primaryKey`, `uniqueConstraints`,
`ParsedForeignKey.columns` and `referencedColumns`, and
`ParsedColumn.references.column` carry `SqlName` instead of `string`.
Display (warnings, `toPascalCase`) reads `.text`. Every comparison
calls `sameColumn`.

## Alternatives considered

- **Fold everything, and close the #625 thread as accepted.** One line
  of change and consistent with today's majority. It leaves a valid
  schema conflated, and it is the behavior the reviewer flagged. The
  owner chose to track the fix instead (2026-10-09).
- **A canonical key per name** (unquoted lowercased, quoted kept
  exactly), compared with `===` and usable in maps. Simpler at call
  sites, but it cannot express the mixed case: a key-based rule must
  pick one folding direction, which is right for PostgreSQL and wrong
  for Oracle, or the reverse. The comparator answers both.
- **Route the exact sites through the comparator too** (this spec's
  first draft of WS1). Seven call sites change, and a source scan must
  then stop an eighth being written the old way. Respelling the
  constraint columns at parse changes one place, and leaves exact
  comparison correct at every site, present and future, within a table.
  It is not the canonical key rejected above: the spelling it gives is
  the column definition's own, not a folded form, so no folding
  direction is chosen. Chosen for WS1 (2026-12-11), as the smaller
  change with nothing for a later site to get wrong.
- **Keep the quote characters in the stored string** and unquote on
  display. Avoids a type change, but every display site must remember
  to strip, and forgetting puts quotes into model names. A type makes
  the compiler find every site.

## Workstreams (each independently shippable)

### 1. A table's constraints name its columns in their own spelling (closes barwise-sl4)

At the end of `parseTableDefinition`, each name in the table's PRIMARY
KEY, UNIQUE and FOREIGN KEY column lists takes the spelling of the one
column of the table it equals ignoring case. A name that equals none is
left as written, as today. A name that equals several, which happens
when two columns differ only in case, is left as written with a
warning naming the table, the name and the columns: which one it means
depends on whether it was quoted and on the dialect, and the parser
keeps neither yet. Written exactly like one of them, it is read as that
one, which PostgreSQL's folding can disagree with for an unquoted name;
written like none, it is read as no column. WS2 replaces the guess.

No parser change and no comparator yet. Every exact site in the
Inventory compares names that now agree, so none of them changes. The
folded sites keep their folding until WS2, which must change them
anyway to see quotes.

Two things are left as they are. An inline column's PRIMARY KEY,
UNIQUE or REFERENCES already carries the definition's spelling. The
referenced side of a foreign key (`referencedColumns`, an inline
`REFERENCES t (c)` target) names another table's column, which may not
be parsed yet; its one reader, `subtypeReading`, already folds. That is
the limit of WS1's guarantee: an exact comparison is right for the
referencing side, within one table. A later exact comparison of
`referencedColumns` with the referenced table's names would bring
barwise-sl4 back for that side, and WS2's scan covers it.

Tests that spell a column in another case on purpose, and how WS1 meets
them:

- `compositeForeignKey.test.ts` uses `FOREIGN KEY (POLICY_ID, ...)` to
  stand for a column the table does not declare. Under SQL's rule it is
  the declared `policy_id`, so it takes a name the table lacks, and a
  new test pins the mixed-case reading.
- `referenceInference.test.ts` leaves the declared relationship
  unasserted in "a declared foreign key in another case", naming
  barwise-sl4. WS1 asserts it.
- `referenceInference.test.ts`'s other two mixed-case tests and
  `keyReferenceTables.test.ts`'s pass unchanged: each compares through
  a folded site, which now sees the definition's spelling.

Acceptance: the barwise-sl4 statement
(`site_id INT, FOREIGN KEY (SITE_ID) REFERENCES region (region_id)`)
imports a NetworkDevice-Region fact type, with and without
`--infer-references`, and no warning. A table-level PRIMARY KEY and a
UNIQUE spelled in another case import as they do in the definition's
case. A composite primary key and foreign keys in mixed case read as
they do in one case. A name that two quoted columns share without case
is read as written, warned about once however many constraints name
it. Removing any one of the three respellings fails a test.

This draft's first WS1 routed the exact sites through a comparator and
pinned that with a source scan (Alternatives considered). With the
names respelled, an exact comparison of a table's own constraint
columns is the right one, so the scan moves to WS2, with the
comparisons it still has to catch.

### 2. The parser keeps quotedness

Introduce `SqlName`, make `unquote` and `identifierList` return it, and
add `sameColumn` in its target signature. Route the folded sites in
the Inventory through it, removing `inferReferences`' local `same`, and
have WS1's respelling match with it. A respelled name takes the matched
column's `SqlName`, its text and its quotedness, so a later comparison
within the table stays exact. Two quoted names that differ only in case
become distinct. WS1's several-match warning becomes the
ambiguous-reference rule here: an unquoted name that matches two quoted
columns is warned about and imported against neither, and a quoted name
matches only its exact column, with no warning.

Acceptance: the #625 thread's table (`PRIMARY KEY ("subject_id")` and
`FOREIGN KEY ("SUBJECT_ID")`) does not infer a subtype. A bare
`subject_id` in a table with both quoted columns produces the
ambiguity warning. Every existing DDL test, the trial's fourteen
dialect files, and `examples/` import unchanged. A test pins that
`DdlImportFormat.ts` compares no column name outside `sameColumn` and
WS1's respelling: a source scan for `.toLowerCase()` applied to a
column name, in an `===`, a `!==` or a `Set` lookup, and for an exact
comparison that involves `referencedColumns`. A new site cannot then be
added the old way; this is the drift guard CLAUDE.md requires for a
must-agree rule.

### 3. Warn when two columns collide on a value type name (provisional: not yet grounded)

After WS2, a table can hold two distinct columns that `toPascalCase`
maps to one value type name. What the model builder does with that
today has not been checked. At minimum the import warns; whether it
also renames one value type is decided when this is grounded.

## API and migration impact

- No public export changes. `SqlName` and `sameColumn` are internal to
  `@barwise/formats`.
- `sqlIdentifiers.ts` has a byte-identical copy in the trial's DDL
  generator for `CREATE_TABLE_PREFIX`, registered in
  `parity.manifest.json`. WS2 does not touch that pattern; if it did,
  the manifest check would fail.
- No downstream package changes. The CLI, MCP and VS Code surfaces call
  the importer and see only different, more correct output.

## Open decisions (for review)

- **Mixed quoted and unquoted comparison.** Recommended: ignore case,
  as above, because the importer has no dialect. The alternative is a
  `--sql-dialect` option that sets the folding direction: exact for
  every dialect, but a new flag for a case no schema has shown.
- **Ambiguous reference: warn and skip, or warn and pick the first.**
  Recommended: skip. Picking one invents a relationship the DDL did not
  determine, and the warning tells the user why it is missing.

## Risks and testing

- WS1 changes behavior only where exact comparison failed before, so
  every existing test should pass unchanged; a test that changes is a
  finding, not a fixture to update. WS1 lists the tests that spell a
  column in another case on purpose, and the two that change.
- WS2 changes the parsed types throughout `DdlImportFormat.ts`. The
  compiler finds every site; the risk is a display site reading
  `.text` where it should compare. The source-scan test it adds keeps
  catching comparisons.
- After each workstream: `npm run build` and the formats and cli tests,
  then the trial's DDL rows, which exercise all fourteen dialects.

## Non-goals

- No change to how table names or dbt column names are compared.
- No dialect detection.
- No change to what the DDL exporter writes.

## Implementation notes

Workstream 1, 2026-12-11. `parseTableDefinition` respells the PRIMARY
KEY, UNIQUE and FOREIGN KEY column lists as planned. The several-match
warning is given once for each name however many constraints name it.
`tests/ddlConstraintColumnCase.test.ts` holds the acceptance cases;
`compositeForeignKey.test.ts` and `referenceInference.test.ts` changed
as WS1 lists. Removing each respelling, the single-match return, the
warning, its once-per-name guard or its exact-spelling branch fails a
test (`scripts/mutate.mjs`, seven of seven); a comment-only change does
not. Before the change, all three constraint kinds were dropped as the
issue describes: the foreign key and the UNIQUE with no warning, the
PRIMARY KEY with "names "ID", which is not a column".
