# The worked example is a wholesale supplier derived from a public benchmark schema

Status: Draft -- no workstream implemented
Created: 2026-11-30
Last-updated: 2026-11-30
Tracking: barwise-zsd
Touches: +barwise/examples/models/wholesale-supply.orm.yaml,
+barwise/examples/wholesale-supply-split.yaml,
+barwise/examples/wholesale-supply-project/,
+barwise/examples/dbt-import/wholesale_supply/,
+barwise/packages/core/tests/project/exampleProjectDrift.test.ts,
barwise/examples/README.md,
barwise/docs/ORM_PROJECT_GUIDE.md,
barwise/docs/MCP.md,
barwise/docs/CLI.md,
barwise/test-plan/fixtures/constraints-showcase.orm.yaml,
barwise/test-plan/cli-checks.sh,
barwise/packages/core/tests/project/splitModel.test.ts,
barwise/packages/core/tests/mapping/referenceModePkType.test.ts,
barwise/packages/core/tests/verbalization/hyphenBindingCorpus.test.ts,
barwise/packages/core/src/mapping/constraintRouting.ts,
barwise/packages/core/src/model/identification.ts,
barwise/packages/mcp/src/tools/split.ts,
barwise/packages/mcp/tests/tools/split.test.ts,
barwise/packages/vscode/package.json,
barwise/packages/cli/tests/dbtUniquenessRoundTrip.test.ts

## Principle

The repository's main worked example, and every other example in its
domain, is replaced by one model of a wholesale supplier, derived from the
TPC-H benchmark's public schema. When this is done the tree does not name
or describe the retired example anywhere.

**Explicit over implicit.** An example in a public repository makes a
claim about where it came from, whether or not anyone wrote the claim
down. The owner does not want the retired example read as drawn from
proprietary material, and asked on 2026-11-30 that it go. A model derived
from a public benchmark schema states its origin in one sentence that
anyone can check.

**Orthogonality.** The retired example does two jobs that should not be
one. It is the thing the project-split guide teaches from, and it is the
only tracked model that carries three shapes other tests draw on. An
example teaches; a fixture covers. This plan separates them: the new
example carries what its domain motivates, and a purpose-built fixture
carries the rest.

This spec does not name what it removes, and its `Touches:` header lists
no file it deletes, because the spec stays in the tree after the removal.
The files are described by location under Inventory, and
`npm run plan-scope` will report them as outside the plan, which the
pull request's reading guide accounts for.

## Should the replacement be imported from the schema's DDL, or authored? (resolved: authored, and checked against the DDL)

Authored. The eight tables written as DDL and run through
`barwise import model --format ddl` give a valid model of 60 object types
and 58 fact types whose names and readings are the column names:
`Orders and LLinenumber have lineitem`, `Partsupp has PsAvailqty`. That is
a table restated, which is what the DDL importer is for and not what a
worked example of conceptual modelling should show.

The authored model is held to the schema from the other side. The DDL that
`barwise export --format ddl` writes from it shall have eight tables whose
keys and foreign keys are the public schema's, the two composite keys
included. That makes the example a demonstration of the round trip a data
engineer cares about: a conceptual model that maps to tables they already
know.

## Scope

In scope:

- When the last workstream has landed, a case-insensitive search of the
  tracked tree for the retired example's domain word, and for the
  brand-like name of its sibling dbt example, shall match nothing.
- When `barwise validate` runs on the new model, it shall report no error
  and no warning.
- When `barwise export --format ddl` runs on the new model, the result
  shall have eight tables, with a two-column key on the supply-offer and
  line-item tables and a two-column foreign key from line item to supply
  offer.
- When `splitModel` runs on the new model with the new split config, it
  shall produce four domains, each valid, and the project rules shall
  report no error.
- When the committed project differs from what `splitModel` produces from
  the committed model and config, a test shall fail.
- When a shape that only the retired model carried among tracked models
  (WS1 lists them) is exercised by a corpus-walking test, a tracked model
  shall still carry it after the removal.
- When a user reads the split tool's help text on any surface, the
  example in it shall use the new model's domain and entity names.

Out of scope:

- Git history. The retired files are in every past commit and in forks.
  Removing them from history is the owner-run rewrite already planned for
  the first removal; its runbook gains these paths. Nothing here changes
  history.
- A second, larger model from the TPC-DS schema. The owner chose TPC-H for
  everything.
- Publishing any performance figure. The example borrows a schema as a
  teaching domain; it runs no benchmark.

## Inventory

Measured at `ce4e9327`.

What is retired: 20 files, about 7,800 lines of text and one image.

| Location               | What                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `docs/`                | one model, 106 object types, the largest tracked model by 46                           |
| `examples/`            | one split config and the project generated from it: 1 manifest, 4 domains, 10 mappings |
| `examples/dbt-import/` | one dbt staging project, 2 files; nothing in the tree references it                    |
| `docs/screenshots/`    | one screenshot of the model in another tool                                            |

What depends on it: 42 other files.

| Area                                          | Files | Verdict                                                                                                                               |
| --------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Split tests, `core` and `mcp`                 | 2     | repointed to the new model; assertions on domain names updated (WS3)                                                                  |
| Corpus-listing tests, `core` and `cli`        | 3     | lists and one inline snapshot updated; see the coverage finding below (WS3)                                                           |
| `test-plan/cli-checks.sh` and two checklists  | 3     | repointed (WS3)                                                                                                                       |
| Split tool help text, `mcp` and `vscode`      | 2     | example rewritten in the new domain (WS3)                                                                                             |
| Guide and reference docs                      | 4     | `ORM_PROJECT_GUIDE.md` rewritten around the new model; `MCP.md`, `CLI.md` and `examples/README.md` regenerated from real output (WS3) |
| Source comments in `core`                     | 2     | reworded to name the shape, not the model (WS4)                                                                                       |
| Specs                                         | 16    | reworded; all are implemented or accepted and none has a row in `spec-status-baseline.json` (WS4)                                     |
| Dated records and release notes               | 3     | Open decision 5                                                                                                                       |
| Study deck, one skill, trial authoring notes  | 3     | reworded (WS4)                                                                                                                        |
| `vitest.shared.ts`, one unit-test path string | 2     | reworded (WS4)                                                                                                                        |
| `correction-baseline.json`, tracker           | 2     | one verdict note and ten issues reworded (WS4)                                                                                        |

**The retired model is the only tracked model with three shapes.** A scan
of the 92 tracked models that load found equality constraints,
disjunctive mandatory constraints and hyphen-bound readings in the
retired files and nowhere else. `hyphenBindingCorpus.test.ts` asserts the
retired model is in its corpus "so this check is checking something";
without a replacement that test would pass on an empty list.
`referenceModePkType.test.ts` takes two of its three snapshot rows from
the retired files; the third, from another example, keeps that case
covered.

**The generated project has no drift test.** Nothing compares the
committed project with a fresh split, which barwise-owi already records.
The new one gets the test in the workstream that creates it.

## Target architecture

```
examples/models/wholesale-supply.orm.yaml     the model; validated by validate:examples
examples/wholesale-supply-split.yaml          four contexts, entity types listed
examples/wholesale-supply-project/            generated: manifest, 4 domains, mappings
examples/dbt-import/wholesale_supply/         dbt sources and staging models, same eight tables
examples/README.md                            the one attribution sentence
```

The model, in the schema's own terms:

| Entity type | Identified by               | Context     |
| ----------- | --------------------------- | ----------- |
| Region      | region key                  | `geography` |
| Nation      | nation key                  | `geography` |
| Part        | part key                    | `catalog`   |
| SupplyOffer | its Part and its Supplier   | `catalog`   |
| Supplier    | supplier key                | `parties`   |
| Customer    | customer key                | `parties`   |
| Order       | order key                   | `orders`    |
| LineItem    | its Order and a line number | `orders`    |

What the domain motivates, each a construct the guide can teach from:

- **Composite identification**, twice: a supply offer by part and supplier,
  a line item by order and line number.
- **A subset constraint across two contexts.** A line item's part and
  supplier must be a pair some supply offer holds. `orders` owns the line
  item and `catalog` owns the offer, so the split reports the constraint
  as crossing a boundary, which is the moment the guide exists to explain.
- **Value constraints** from the schema's documented domains: order
  status, return flag, line status, ship mode, ship instruction, market
  segment, order priority, and the ranges for quantity, discount, tax and
  size.
- **Value comparisons**: a line item ships on or after its order date and
  is received on or after it ships.
- **A frequency constraint**: an order has at most seven line items.
- **Hyphen-bound readings**, where an adjective belongs to the noun:
  `Part has retail- Price`, `LineItem has extended- Price`.

The attribution, once, in `examples/README.md`:

> The wholesale-supply example is derived from the TPC-H benchmark's
> schema. It is not a TPC benchmark, and nothing here is comparable to
> published TPC-H results.

TPC's name appears there and in this spec, and in no file name, test name
or tool help text.

## Alternatives considered

- **Import the DDL and commit the result.** Rejected above: it restates
  tables. It stays useful as a contrast the guide can show in two lines.
- **Split one of the invented trial companies.** Twelve are already in
  `trial/customers/`, each about 60 object types. They were generated to
  stress importers, their domains are not ones a reader recognises, and
  the owner chose a benchmark schema instead.
- **Give the new example every shape the retired one had.** Equality and
  disjunctive mandatory constraints are not in the benchmark's schema or
  its documented rules. Adding them would mean inventing rules and still
  calling the model "derived from". Rejected; Open decision 3.
- **Delete with no replacement.** The split feature would lose its guide
  and its only end-to-end tests on a real model on three surfaces.
- **Rename the retired example's nouns and keep its structure.** The
  structure is what someone would compare. Rejected by the owner's
  instruction that the examples go.

## Workstreams (each independently shippable)

Additive first, destructive last. The suite is green after each.

### 1. Coverage inventory, and a fixture for what the new example will not carry

Measure, do not assume. For every test that reads tracked models, run it
with the retired files absent and record what changes: a list entry, a
snapshot row, a branch no longer reached. The scan above found three
shapes; this confirms them by execution and finds any the scan's feature
list did not name. Then extend `test-plan/fixtures/constraints-showcase.orm.yaml`
with an equality and a disjunctive mandatory constraint, regenerate its
five goldens with the reason in the commit, and point
`hyphenBindingCorpus.test.ts`'s premise at whichever tracked model will
carry hyphen binding after WS2. Nothing is deleted.

### 2. The model, its split, and its dbt twin (provisional: not yet grounded)

Author `wholesale-supply.orm.yaml` to the table above; write the split
config; generate the project with `barwise project split`; add the drift
test; add the dbt project and one test that imports it, so the example
cannot rot unread as its predecessor did. Add the attribution to
`examples/README.md`. Not yet grounded: that the relational mapper
absorbs every attribute into exactly eight tables, and that the split
reports the cross-context subset constraint the way the retired model's
split did. Both are Scope requirements, so a miss is a finding about the
mapper or the split, to be reported and not worked around in the model.

### 3. Repoint everything that executes or instructs (provisional: not yet grounded)

Split tests, corpus lists, `cli-checks.sh`, the tool help text on `mcp`
and `vscode`, and the four user-facing docs. `MCP.md`'s sample output and
the guide's numbers are regenerated from real runs, not edited by hand.
After this the retired files are still present and nothing that runs or
teaches refers to them.

### 4. Remove, and reword every mention (provisional: not yet grounded)

Delete the 20 files. Reword the specs, comments, deck, skill, tracker
entries and the corrections-baseline note so each still says what it
said without naming or describing the retired example, as the first
removal did for two specs. Run the Scope search and require zero. Close
barwise-owi in the tracker follow-up, since the drift test it asks for
exists for the project that replaced its subject.

## API and migration impact

- No package's public API changes. Two comments in `core/src` are
  reworded, and the split tool's `domains` description changes on `mcp`
  and in the `vscode` manifest; the capability matrix is untouched.
- A user who followed the guide against the retired model has a project
  on disk that no longer matches the repository's example. The guide's
  commands are the same; only the model they name changes.
- `validate:examples` gains one model, because the new one lives under
  `examples/models/` (Open decision 1).

## Open decisions (for review)

Resolved by the owner on 2026-11-30, before this was written: the
replacement is derived from TPC-H and not TPC-DS; it is named for its
domain, with TPC attributed once; every mention is reworded, not only
what breaks; PR #1028 merged first and this is its own change.

1. **Where the model lives.** Recommended: `examples/models/`, where
   `validate:examples` already globs, so the worked example is validated
   on every pull request. The retired model sits in `docs/`, beside the
   guide that links it, and is validated by no gate. The alternative
   keeps the guide's relative link shorter and the model unchecked.
2. **How many pull requests.** Recommended: two. The first carries WS1 to
   WS3 and removes nothing; the second carries WS4 and is almost all
   deletion and rewording. A deletion behind an addition gets less
   scrutiny than it deserves, and the second is the one whose claim, a
   search that matches nothing, is cheapest to verify alone. One pull
   request is the alternative; four is the house default and costs three
   more review-and-merge rounds for changes that are small apart.
3. **The shapes the new example will not carry.** Recommended: the
   showcase fixture carries equality and disjunctive mandatory, and the
   example carries only what the benchmark's schema and documented rules
   state. The alternative is to model customers and suppliers as subtypes
   of a party, which makes a disjunctive mandatory constraint natural and
   is good modelling, but is a structure the schema does not have, in a
   model that says it is derived from that schema.
4. **The dbt example.** Recommended: replace it with the same eight
   tables as dbt sources and staging models, and import it in one test.
   Nothing references the one being retired, so deleting it alone is the
   cheaper alternative and leaves `barwise import dbt` with no example.
5. **Dated records.** Two point-in-time reviews and one set of release
   notes mention the retired example in a line each. The convention is
   that a dated record is never edited. Recommended: reword those lines
   and say so in the pull request, because the owner's instruction was
   every mention. The alternative leaves three lines that say the
   example existed.
6. **Keeping it from coming back.** Recommended: one sentence in the root
   `CLAUDE.md` conventions, "Example models take their domain from a
   public benchmark schema or from the invented trial companies", with
   the reason that an example's origin should be checkable. A session
   that needs an example imitates the ones it finds, and after this
   change it finds none in the retired domain; the sentence covers the
   case where it reaches for one anyway. A check is the alternative, and
   a check for a word has to contain the word.

## Risks and testing

- **Coverage lost by deletion.** The inventory's scan names features I
  thought to look for. WS1 measures by running the tests without the
  files, which finds what the scan's list did not. Before the first
  removal an independent reviewer checked that every shape the deleted
  model gave the round-trip test was given by another; the same check
  runs here before WS4, by someone other than the author.
- **The author's review is not a review.** On PR #1028 the author's own
  checks cleared a spec that an independent reviewer then sent back
  (barwise-dv5). This plan gets an independent review before its
  `Plan-reviewed:` line, and each pull request gets one before a verdict.
- **Fair use of the benchmark's name.** TPC's fair-use quick reference
  asks that derived work say "derived from" where it uses a benchmark's
  name and state that it is not comparable to published results. The
  attribution does both. What was read is the 2019 quick reference, not
  the full current policy or the licence for TPC's tools, none of which
  are redistributed here. The owner is not a lawyer's client in this
  spec; if that matters, it is a question for counsel before WS2.
- **Regenerated goldens.** Extending the showcase fixture changes five
  goldens. They are regenerated by `UPDATE_GOLDEN=1`, never by hand, and
  the diff should show only the two new constraints.
- **The search can pass for the wrong reason.** A search for a word
  passes if the word was misspelled in the search. WS4's check is run
  first on `main`, where it must match, and then on the branch.
- **Order of landing.** WS1 before WS4 is the constraint that matters;
  WS2 and WS3 can land together.

## Non-goals

- Changing what `project split` does. If WS2 finds the split or the
  mapper wrong on the new model, that is a finding with its own issue.
- A benchmark. No data is generated, no query is run, no figure is
  published.
- Rewriting history, or editing pull requests and comments on GitHub
  that name the retired example. Both belong to the owner-run cleanup.
