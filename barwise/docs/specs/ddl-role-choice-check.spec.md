# The DDL export writes an exclusive-or, inclusive-or or exclusion over one table's columns as a CHECK

Status: Draft -- no workstream implemented

Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-qly
Touches: barwise/packages/core/src/mapping/constraintRouting.ts,
barwise/packages/core/tests/mapping/ConstraintRouting.test.ts,
barwise/packages/cli/tests/docs/whyOrmExample.test.ts,
barwise/packages/cli/tests/characterization/golden/,
barwise/packages/formats/tests/,
barwise/packages/vscode/tests/unit/exportDdlCommand.test.ts,
README.md

When every role of an exclusive-or, a disjunctive mandatory (inclusive-or)
or an exclusion maps to its own single column in the common player's
table, the constraint router shall write the rule as one `CHECK` on that
table, through the dialect's CHECK channel, instead of spilling it as "not
expressible in SQL DDL". Every other shape keeps spilling as today. The
README's own showcase (an order is shipped to an address or collected from
a store, never both and never neither) is the case: today the export
writes that rule as a comment above two nullable columns.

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
domains, and the trial's C02 bank kernel. The scan is a throwaway script
over `RelationalMapper` and the constraint operands; the count is a
snapshot, not a check.

## Scope

In scope, all in `routeAll` in `core/src/mapping/constraintRouting.ts`:

- When an `exclusive_or`, `disjunctive_mandatory` or `exclusion` names
  roles (not subtype facts), each role is in a fact type of arity 2 or
  more, and each role is carried by exactly one column of its own player's
  table (the test `mandatoryGap` already uses), the router shall route one
  CHECK on that table through `route("check", ...)`.
- The predicate, with `p(r)` meaning "`r`'s column IS NOT NULL":
  - disjunctive mandatory: `CHECK (p(a) OR p(b) ...)`;
  - exclusion: `CHECK (n(a) + n(b) ... <= 1)`;
  - exclusive-or: `CHECK (n(a) + n(b) ... = 1)`;
    where `n(r)` is `CASE WHEN r IS NULL THEN 0 ELSE 1 END`. Each form is the
    same for two roles or ten.
- When the dialect has no CHECK (snowflake, bigquery, redshift) the
  constraint spills as `route` spills every CHECK: "CHECK is not supported
  by <dialect>", at the same table. The three schema-only exports (OpenAPI,
  Avro, dbt) see the same, through their profiles with `check: "absent"`,
  so their reports do not change except for that reason text.
- The constraint is placed on the table for DDL lineage, as every routed
  clause is.
- When the constraint is nested in a fact type (all its roles in one fact
  type), the same rule applies: today such a constraint reaches the
  `default` spill, and it goes through the same helper instead.

Out of scope:

- Reading the CHECK back on DDL import. The importer names a CHECK it
  cannot read ("is not imported"), so the round trip loses the rule as it
  does today, where it is a comment. Filed as its own issue; it belongs
  with `ddl-round-trip-fixed-point.spec.md`'s grammar.
- Roles stored in another table, roles with a composite (multi-column)
  foreign key, unary roles (a flag column, where "plays the role" is the
  flag's value, not whether it is null), and constraints over subtypes.
  They spill as today, each with its own reason.
- Quoting reserved column names. PR 1044 (barwise-rck), not yet merged,
  adds an identifier function to `routeConstraints`; whichever lands second
  applies it to these columns too.

## Inventory

| Module                                                           | Current state                                                                       | Verdict                                                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `core/src/mapping/constraintRouting.ts`                          | the three kinds spill "not expressible in SQL DDL" from `routeAcross`/`default`     | one helper, `roleChoiceColumns`, and a branch in both places                         |
| `core/tests/mapping/ConstraintRouting.test.ts`                   | no test for these kinds                                                             | tests per kind, per spilled shape, and for a dialect without CHECK                   |
| `cli/tests/docs/whyOrmExample.test.ts`, `README.md`              | pin the limitation "does not yet generate that CHECK"                               | the test now pins the CHECK per dialect; the README paragraph says barwise writes it |
| `cli/tests/characterization/golden/constraints-showcase.ddl.txt` | the exclusive-or is a comment                                                       | regenerated: a CHECK on `person`                                                     |
| `formats/tests/`, `vscode/tests/unit/exportDdlCommand.test.ts`   | some assertions use an exclusive-or or exclusion as their "not expressible" example | re-read each: keep the assertion's intent with a constraint that still spills        |

`renderDdl` and the DDL exporter need no change: they inject routed
clauses and spilled comments already.

## Target architecture

```ts
// constraintRouting.ts, inside routeAll
const routeRoleChoice = (inView: ConstraintInView): boolean => {
  const [c] = inView; // exclusive_or | disjunctive_mandatory | exclusion, over roles
  const cols = roleChoiceColumns(c.roleIds, model, schema);
  if (typeof cols === "string") return false; // the caller spills, with this reason
  route(
    "check",
    `CHECK (${choicePredicate(c.type, cols.columns)})`,
    cols.table,
    inView,
  );
  return true;
};
```

`roleChoiceColumns` returns `{ table, columns }` or a reason string naming
the first shape that rules it out; the caller spills with that reason, so
the comment says why rather than "not expressible in SQL DDL".

## Alternatives considered

The owner was not available to ask, and the instruction for this run was to
take the simpler shape where a choice is open and say so. Each choice below
was taken that way and can be revisited in review.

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

The whole change, in one PR: the helper and both call sites, the tests, the
README paragraph and its test, and the golden and assertions that used one
of these kinds as their example of a spill. It touches only the router;
everything downstream already handles a routed CHECK.

## API and migration impact

- No public API changes. `routeConstraints` returns one more clause and one
  fewer spill for these models.
- DDL output changes for any model with the shape: a CHECK where a comment
  was, on the four dialects with CHECK; a reworded comment on the three
  without. Anyone who applied the DDL by hand added this CHECK themselves
  or not at all; re-applying may now refuse rows that break the rule, which
  is the point.

## Open decisions (for review)

None.

## Risks and testing

- A wrong predicate rejects valid rows or admits invalid ones. Each kind
  gets a test that creates a table with the routed CHECK in an in-memory
  database (`node:sqlite`, part of the pinned Node, so no dependency) and
  inserts every null/non-null combination of two and of three columns,
  comparing what the database accepts with the rule.
- Each spilled shape keeps its spill, with a test per shape.
- Mutations through `scripts/mutate.mjs`: swap `= 1` for `<= 1`; drop the
  "own player's table" test; drop the multi-column refusal.
- The trial lane's `model-roundtrip:ddl` rows are graded on the diff of the
  round trip, which loses the rule before and after; run `trial:offline`
  to confirm no row changes.

## Non-goals

- No new constraint kind, no change to verbalization, and no change to
  how any other constraint routes.
