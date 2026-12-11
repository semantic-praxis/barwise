# The DDL export writes an exclusive-or, inclusive-or or exclusion over one table's columns as a CHECK

Status: Implemented -- workstream 1 (see Implementation notes)

Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-qly
Plan-reviewed: 98a26d1b (code-review, pr-review)
Touches: barwise/packages/core/src/mapping/constraintRouting.ts,
barwise/packages/core/tests/mapping/ConstraintRouting.test.ts,
barwise/packages/cli/tests/docs/whyOrmExample.test.ts,
barwise/packages/cli/tests/characterization/golden/,
.beads/issues.jsonl,
README.md

When an exclusive-or, a disjunctive mandatory (inclusive-or) or an
exclusion names at least two distinct roles, and every one of them maps to
its own single column in one common table, the table of the roles'
player, the constraint router shall write the rule as one `CHECK` on that
table, through the dialect's CHECK channel, instead of spilling it as "not
expressible in SQL DDL". Every other shape keeps spilling exactly as today:
the same reason, at the same table. The README's own showcase (an order is
shipped to an address or collected from a store, never both and never
neither) is the case: today the export writes that rule as a comment above
two nullable columns.

## Principle

Explicit over implicit, and the router's own rule: a constraint is
enforced, recorded or reported, and it is enforced whenever the target
can state it. The router already writes a value comparison between two
columns of one table as a CHECK (`value_comparison`). A choice between
roles stored as nullable columns of one row is the same kind of rule: a
predicate over one row's columns. Calling it "not expressible" is wrong,
and it is the example the README uses to argue for ORM.

## Observed today (at 3412b424)

Over the tracked `.orm.yaml` files that load and map (92 of 165; the rest
are projects, fragments or invalid on purpose), the three constraint kinds
fall into these shapes. "One table, one column each" is the shape this
spec writes as a CHECK.

| Kind                  | Shape                                   | Count |
| --------------------- | --------------------------------------- | ----- |
| exclusive_or          | one table, one column each              | 3     |
| exclusive_or          | over subtypes                           | 6     |
| disjunctive_mandatory | one table, one column each              | 4     |
| disjunctive_mandatory | a role stored in another table, or none | 6     |
| exclusion             | one table, one column each              | 1     |
| exclusion             | over subtypes                           | 8     |
| exclusion             | a role stored in another table, or none | 5     |

The eight in scope are in `examples/models/order-handover.orm.yaml`,
`test-plan/fixtures/constraints-showcase.orm.yaml`,
`packages/core/tests/integration/fixtures/phase2Constraints.orm.yaml`,
`docs/auction.orm.yaml`, the auction project's `catalog` and `payments`
domains, and the trial's C02 bank kernel. All eight span fact types, so
all reach `routeAcross`; none is nested in one fact type. The scan is a
throwaway script over `RelationalMapper` and the constraint operands; the
count is a snapshot, not a check.

## Scope

In scope, all in `routeAcross` in `core/src/mapping/constraintRouting.ts`:

- When an `exclusive_or`, `disjunctive_mandatory` or `exclusion` names
  roles (not subtype facts), names at least two distinct roles, each role
  is in a fact type of arity 2 or more, each role is carried by exactly
  one column of its own player's table (the test `mandatoryGap` already
  uses), and those tables are one table, the router shall route one CHECK
  on that table through `route("check", ...)`.
- The predicate, with `p(r)` meaning "`r`'s column IS NOT NULL":
  - disjunctive mandatory: `CHECK (p(a) OR p(b) ...)`;
  - exclusion: `CHECK (n(a) + n(b) ... <= 1)`;
  - exclusive-or: `CHECK (n(a) + n(b) ... = 1)`;
    where `n(r)` is `CASE WHEN r IS NULL THEN 0 ELSE 1 END`. Each form is the
    same for two roles or ten.
- When the dialect has no CHECK (snowflake, bigquery, redshift) the
  constraint spills as `route` spills every CHECK: "CHECK is not supported
  by <dialect>", at the table the CHECK would have gone on. That is the
  common player's table, which can differ from where the comment sits
  today (`nearestTable`: the first spanned fact type's table, or its first
  entity player's). A test covers a model where the two differ.
- The three schema-only exports (OpenAPI, Avro, dbt) report only the
  constraint, not the reason (`unreportedConstraintSpecs` and
  `routeUniqueOnly` drop it), so their output does not change.
- The constraint is placed on the table for DDL lineage, as every routed
  clause is.

Out of scope:

- Constraints nested in one fact type. They reach the switch's `default`
  and keep spilling there. None qualifies in practice: two roles of one
  fact type are rarely both single columns of one player's table, and the
  scan found none.
- Reading the CHECK back on DDL import. The importer names a CHECK it
  cannot read ("is not imported"), so the round trip loses the rule as it
  does today, where it is a comment. Filed as barwise-v1f; it belongs
  with `ddl-round-trip-fixed-point.spec.md`'s grammar.
- Roles stored in another table, roles with a composite (multi-column)
  foreign key, unary roles (a flag column, where "plays the role" is the
  flag's value, not whether it is null), a repeated role, and constraints
  over subtypes. They spill exactly as today.
- Quoting reserved column names. PR 1044 (barwise-rck), not yet merged,
  adds an identifier function to `routeConstraints`; whichever lands second
  applies it to these columns too.
- Where Databricks takes a CHECK. Its profile says `check: "native"` and
  the exporter writes the CHECK inside CREATE TABLE, which Databricks
  refuses: its CREATE TABLE takes only PRIMARY KEY, UNIQUE and FOREIGN KEY,
  and a CHECK goes in `ALTER TABLE ... ADD CONSTRAINT` afterwards. That is
  true today for every value-constraint CHECK; this change adds more of
  the same. Filed as barwise-f0n; the fix is in the profile and the
  exporter, not here.

## Inventory

| Module                                                           | Current state                                                            | Verdict                                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `core/src/mapping/constraintRouting.ts`                          | the three kinds spill "not expressible in SQL DDL" from `routeAcross`    | one helper, `roleChoiceColumns`, called from `routeAcross` before its last spill                                 |
| `core/tests/mapping/ConstraintRouting.test.ts`                   | no test for these kinds                                                  | tests per kind, per refused shape, and for a dialect without CHECK                                               |
| `cli/tests/docs/whyOrmExample.test.ts`, `README.md`              | pin the limitation "does not yet generate that CHECK"                    | the test pins the CHECK on the four dialects with one and the "not supported" comment on the other three; README |
| `cli/tests/characterization/golden/constraints-showcase.ddl.txt` | the exclusive-or is a comment                                            | regenerated: a CHECK on `person`                                                                                 |
| `formats/tests/`, `vscode/tests/`                                | their "not expressible" assertions use a ring or a cross-table exclusion | unchanged: those shapes still spill with the same reason                                                         |

The README paragraph says barwise writes the rule as a CHECK, quotes the
predicate barwise emits (the count form, not the hand-written pairwise
form it shows today), and says that snowflake, bigquery and redshift get
the comment, because they have no CHECK.

`renderDdl` and the DDL exporter need no change: they inject routed
clauses and spilled comments already.

## Target architecture

Written as a sketch before the change and built as sketched; the
Implementation notes record the details.

```ts
// constraintRouting.ts, in routeAcross, after the subtype branch and the
// unique branch, before the last spill
const choice = roleChoiceColumns(c, model, schema);
if (choice !== undefined) {
  route(
    "check",
    `CHECK (${choicePredicate(c.type, choice.columns)})`,
    choice.table,
    inView,
  );
  return;
}
spill(inView, "not expressible in SQL DDL", nearestTable(inView));
```

`roleChoiceColumns` takes the constraint and returns `{ table, columns }`
when the shape qualifies, and `undefined` otherwise. It checks the kind
itself and reads `roleIds` only for a kind that names roles, so a caller
cannot pass it a constraint over subtypes or with no roles. A refused shape
falls through to the spill that is there today.

## Alternatives considered

The owner was not available to ask, and the instruction for this run was to
take the simpler shape where a choice is open and say so. Each choice below
was taken that way and can be revisited in review.

- **A reason per refused shape** ("a role is stored in another table",
  "a role has a composite key"). More useful in the comment, but it
  rewords the DDL of every model with a refused shape (11 constraints in
  the scan) and the tests that pin "not expressible in SQL DDL". Lost to
  keeping refused shapes exactly as they are; worth its own change.
- **Also route constraints nested in one fact type.** No model has one
  that qualifies, so the branch would add code and tests for no output.
- **The README's hand-written form for two roles**
  (`(a IS NOT NULL AND b IS NULL) OR (a IS NULL AND b IS NOT NULL)`). Reads
  well for two and grows as n squared; a second form for n > 2 doubles
  what a reader and the tests must know. Lost to one count form per kind.
- **`num_nonnulls(a, b) = 1`.** Postgres only.
- **Comparing booleans (`(a IS NULL) <> (b IS NULL)`).** Short for two roles,
  but it states "exactly one" only for two and has no form for "at most
  one" over three.
- **Treat a composite foreign key as played when all its columns are
  non-null.** Correct, but MATCH SIMPLE lets a partial key through, so the
  CHECK would have to say which. Left as a spill until a model needs it.

## Workstreams

### 1. Route the three kinds as a CHECK when their columns share a table

The whole change, in one PR: the helper and its call in `routeAcross`, the
tests, the README paragraph and its test, and the golden. It touches only
the router; everything downstream already handles a routed CHECK.

## API and migration impact

- No public API changes. `routeConstraints` returns one more clause and one
  fewer spill for these models.
- DDL output changes only for a model with the shape: a CHECK where a
  comment was, on the four dialects with CHECK; on the three without, the
  comment's reason becomes "CHECK is not supported by <dialect>", and it
  may move to the common player's table. Anyone who applied the DDL by
  hand added this CHECK themselves or not at all; re-applying may now
  refuse rows that break the rule, which is the point.
- Every other model's DDL is unchanged.

## Open decisions (for review)

None.

## Risks and testing

- A wrong predicate rejects valid rows or admits invalid ones. Each kind
  gets a test that creates a table with the routed CHECK in an in-memory
  database (`node:sqlite`, part of the pinned Node, so no dependency) and
  inserts every null/non-null combination of two and of three columns,
  comparing what the database accepts with the rule.
- Each refused shape keeps its spill, with its reason and table, with a
  test per shape: a role in another table, a composite key, a unary role,
  a repeated role, and roles in two different player tables.
- A dialect without CHECK gets the "not supported" comment at the common
  player's table, tested on a model where `nearestTable` names another.
- Mutations through `scripts/mutate.mjs`: swap `= 1` for `<= 1`; drop the
  "own player's table" test; drop the multi-column refusal; drop the
  distinct-roles test.
- The trial lane's `model-roundtrip:ddl` rows are graded on the diff of the
  round trip, which loses the rule before and after; run `trial:offline`
  to confirm no row changes.

## Tripwires

- A model with a qualifying constraint nested in one fact type. The scan
  found none; one would reopen the nested branch this spec drops.
- Any trial row that changes under `trial:offline`. The round trip loses
  the rule before and after, so a change means the CHECK reached the
  importer in a way the spec did not expect.
- A golden or assertion outside the Touches list that has to change.
  Refused shapes are meant to keep their exact output, so that would mean
  the helper accepted a shape it should refuse.

## Implementation notes

- Workstream 1 landed as the sketch: `roleChoiceColumns` and
  `choicePredicate`, called from `routeAcross` before its last spill.
  The constraint, not its `roleIds`, is passed, so the kind check and the
  missing-roles check are the helper's.
- The refusals the tests pin: a single role, a repeated role, a unary
  role, a composite key, a role stored in an associative table, a column
  in another player's table (the objectified fact's key), and roles
  stored in two tables. Each keeps "not expressible in SQL DDL" at
  `nearestTable`.
- The only golden that moved is `constraints-showcase.ddl.txt`: the
  exclusive-or comment became a CHECK on `person`. No formats or vscode
  assertion changed, as the plan review predicted.
- The README names Databricks as needing the CHECK moved to an
  `ALTER TABLE` by hand until barwise-f0n, and the test pins that line.
- `whyOrmExample.test.ts` derives the dialects without CHECK from the
  profiles, so a dialect that gains or loses CHECK fails it.

## Non-goals

- No new constraint kind, no change to verbalization, and no change to
  how any other constraint routes.
