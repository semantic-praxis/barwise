# The retired worked example leaves the tree: its files, its pictures, and every description of it

Status: Implemented
Created: 2026-11-30
Last-updated: 2026-12-23
Plan-reviewed: 3c25f945 (code-review, pr-review; the eighth pass, whose nine findings are the amendments made with workstream 1)
Tracking: barwise-yfl
Touches: +barwise/test-plan/fixtures/split-fixture.orm.yaml,
+barwise/test-plan/fixtures/split-fixture.split.yaml,
+barwise/test-plan/fixtures/split-project/,
+barwise/scripts/removed-model-traces.mjs,
+barwise/scripts/tests/removed-model-traces.test.mjs,
barwise/scripts/tests/expected-counts.json,
barwise/knip.json,
-barwise/docs/screenshots/,
-barwise/examples/dbt-import/,
barwise/packages/cli/tests/characterization/golden/,
barwise/packages/cli/tests/characterization/golden.test.ts,
barwise/scripts/validate-examples.sh,
.claude/skills/articulation/SKILL.md,
CLAUDE.md,
barwise/correction-baseline.json,
barwise/docs/CLI.md,
barwise/docs/MCP.md,
barwise/docs/ORM_PROJECT_GUIDE.md,
barwise/docs/REPO_REVIEW-2026-06.md,
barwise/docs/anki/09-projects-and-mappings.txt,
barwise/docs/release-notes/2.0.0.md,
barwise/docs/specs/archive/ci-hardening.spec.md,
barwise/docs/specs/archive/entity-centric-layout.spec.md,
barwise/docs/specs/archive/manual-test-plan.spec.md,
barwise/docs/specs/archive/orm-project-tooling.spec.md,
barwise/docs/specs/binary-reverse-reading-verbalization.spec.md,
barwise/docs/specs/ddl-round-trip-fixed-point.spec.md,
barwise/docs/specs/diagram-references-by-id.spec.md,
barwise/docs/specs/diagram-view-reload-scope.spec.md,
barwise/docs/specs/enterprise-trial.spec.md,
barwise/docs/specs/external-preferred-identifier.spec.md,
barwise/docs/specs/identification-declared-once.spec.md,
barwise/docs/specs/iri-identity.spec.md,
barwise/docs/specs/mandatory-role-routing.spec.md,
barwise/docs/specs/model-lint.spec.md,
barwise/docs/specs/nary-mandatory-verbalization.spec.md,
barwise/docs/specs/objectification-absorption.spec.md,
barwise/docs/specs/one-to-one-entity-uniqueness.spec.md,
barwise/docs/specs/orm-format-3.spec.md,
barwise/docs/specs/ossie-export-verified-by-reimport.spec.md,
barwise/docs/specs/reading-hyphen-binding.spec.md,
barwise/docs/specs/skills-restructure.spec.md,
barwise/docs/specs/split-model-tool.spec.md,
barwise/docs/surface-parity-audit-2026-10-12.md,
barwise/examples/README.md,
barwise/packages/cli/tests/dbtUniquenessRoundTrip.test.ts,
barwise/packages/core/src/import/claimValueType.ts,
barwise/packages/core/src/mapping/constraintRouting.ts,
barwise/packages/core/src/model/ReadingOrder.ts,
barwise/packages/core/src/model/identification.ts,
barwise/packages/core/src/model/valueDomain.ts,
barwise/packages/core/src/project/splitModel.ts,
barwise/packages/core/src/verbalization/constraints/phase1.ts,
barwise/packages/core/src/verbalization/constraints/sentence.ts,
barwise/packages/core/tests/mapping/ConstraintRouting.test.ts,
barwise/packages/core/tests/mapping/referenceModePkType.test.ts,
barwise/packages/core/tests/model/preferredIdentifiers.test.ts,
barwise/packages/core/tests/model/readingHyphenBinding.test.ts,
barwise/packages/core/tests/project/splitModel.test.ts,
barwise/packages/core/tests/query/anchors.test.ts,
barwise/packages/core/tests/serialization/ProjectSerializer.test.ts,
barwise/packages/core/tests/verbalization/hyphenBindingCorpus.test.ts,
barwise/packages/core/tests/verbalization/naryMandatory.test.ts,
barwise/packages/diagram/tests/session/modelSummary.test.ts,
barwise/packages/formats/tests/BarwiseAnnotation.test.ts,
barwise/packages/mcp/src/tools/split.ts,
barwise/packages/mcp/tests/tools/split.test.ts,
barwise/packages/vscode/package.json,
barwise/packages/vscode/tests/unit/resolveModelSource.test.ts,
barwise/test-plan/README.md,
barwise/test-plan/cli-checks.sh,
barwise/test-plan/fixtures/constraints-showcase.orm.yaml,
barwise/test-plan/vscode-checklist.md,
barwise/trial/AUTHORING.md,
barwise/vitest.shared.ts

## Principle

After this change the tracked tree does not contain the retired worked
example, does not show it, and does not describe it.

**Explicit over implicit.** The owner does not want any example here read
as drawn from proprietary material, and asked on 2026-11-30 that the
repository's main worked example and the others in its domain go. A
removal that leaves the model's pictures and its entity names in place
has not done that, whatever a search says.

**A word search is the shadow; "nothing here shows or describes it" is
the property.** The first plan for this work (withdrawn for rework;
barwise-zsd tracks its successor) made its finish line a search for the
domain word. A review showed that search passing with seven screenshots
of the model still in the tree. The second plan added a search for the
model's compound names and an inventory of "lines describing it with
neither", and a second review found half again as many such lines as the
inventory listed, in places no check reached.

**Neither a list nor a search settles it. A second reader does.** Two
reviews each found describing lines the author's inventory had not. The
plan then defined "describes" by rules a script runs, and three more
reviews each found a line the rules of the day passed over: a reading
quoted as a template, prose about the pictures, a sentence that numbers
its two players, a three-player fact quoted with one player left out. A
rule can be written for each after the fact, and each leaves the next.

Whether a line describes a model is a reader's judgment. So the script
below is a floor, one that two people can run and get one answer from.
Every file it or the inventory points at is read whole, not by its
matching lines. And the change is finished by a reader who did not write
it, holding the retired model and looking for anything else. What that
shows is that seven rules and two readers found nothing more. It does
not show that nothing is there, and the pull request says so in those
words.

This spec does not name what it removes. Its `Touches:` header lists the
files it changes and, of what it deletes, the two directories whose
names say nothing; the other deleted paths are left out, since their
names would say it. The tracker is changed too
(workstream 4, decision 3) and is not listed either: this branch changed
it to file the plan's own issues before the plan existed, and
`check:plan-review` reads the first change to a listed path as
implementation begun. The spec stays in the tree afterwards.

## What counts as describing it? (resolved: a reader's judgment, fed by a script and by whole files)

A line describes the retired model when a reader who knows the model
would recognise one of its facts, its names or its pictures in it. Three
things feed that judgment.

**The script's candidates.** The retired files are read from git, at a
commit that still has them, and seven things are taken from them. A
tracked line outside the retired files is a candidate when it matches
any of them.

1. One of the model's compound object type names: a name with an inner
   capital or an underscore. Whole word, case as written. When the name has an
   inner capital, also its snake_case form, as a whole word or the start
   of a longer snake_case one, which is how a table or key column the
   mapper derives from the name is written. A name that is compound only
   by an underscore gives no such form: lower-cased it is an ordinary
   column name, and one of them alone matched 782 lines of unrelated SQL.
2. One of its fact type ids. Whole word, case as written.
3. The first eight hexadecimal characters of one of its role GUIDs, in
   either case. The tree quotes them truncated, so a search for whole
   GUIDs finds one file where there are four.
4. Two players of one of its fact types, together. A line is a candidate
   when it holds one player's name and a different player of the same
   fact type is named on that line or within three lines either side;
   each as a whole word, case as written. For a fact type of two roles
   that is both players. For a longer one any two are enough, since
   prose quotes a long fact with a player left out. A subtype and its supertype
   count as two players of one fact. A name may carry one
   trailing digit, which is how a sentence numbers two roles. In a
   `.jsonl` file a line is a whole record and the window is that line.
   A fact type whose roles are all played by one type has one name,
   which alone is an ordinary word; for it, a line is a candidate when
   it holds that name twice or more, a trailing digit allowed, and the
   words of one of its readings between the placeholders.
5. One of its readings with the players filled in, with and without the
   hyphen of a hyphen-bound reading. Any case, runs of whitespace as one
   space.
6. One of its reading templates as written, placeholders included, when
   no model that stays uses the same template. Tests and specs quote a
   reading this way with no player nearby. Also such a template with its
   first or its last placeholder left off, and its words between the
   placeholders when there are two or more. A model stays when it is at
   both revisions: a fixture this change adds does not excuse a template,
   and neither the showcase's new reading nor the split fixture takes a
   reading from the retired model.
7. The base name of a removed file, when no file that stays has the same
   one, and the last two components of a removed directory's path. This
   finds prose about the deleted pictures, which nothing taken from the
   model can.

Ordinary single words from the model (a dozen or so, each used in a
hundred-odd unrelated files) are not searched for alone. Rule 4 is what
catches them when they are used together to describe one of its facts.

**Whole files.** Every file in this plan's header, and every other file
in which a candidate at the base commit is judged a description, is read
from top to bottom against the model: by the author when rewording it,
and again by the reviewer. A file whose candidates are all coincidences
is not: the rules name the tracker, generated JSON and a dozen unrelated
tests that way, and a claim that two readers read those whole would be
one nobody could keep. In a `.jsonl` file or a JSON file of one line,
the unit read whole is the record. Every line that a review of this plan
found and the rules of the day had missed was in a file the header
lists. The pull request gives the number of files read whole.

**A reader who did not write the change.** The independent reviewer is
given the retired model's path at the base commit and asked for anything
in the final tree that describes it, by any means, the script included.

**When a reader finds what the rules missed.** It is reworded where it
stands. If a rule can express it, the script and its tests gain the
case, and the script is run again; if none can, the pull request says
so. The plan is not reopened for it. Rules 6 and 7, the trailing digit,
the one-player case and the any-two-players case of rule 4 each came
from a review of this plan in that way, as did the snake_case form in
rule 1, subtype pairs in rule 4 and the fragments in rule 6.

### The script

`scripts/removed-model-traces.mjs --from <rev> [--to <rev>] [--search <rev> | --worktree]`
takes "removed" to mean every path present at `--from` and absent at
`--to`, derives the seven lists from those files as git holds them, and
searches the tree of `--search` (by default `--to`) outside the removed
paths. It prints the two revisions as full commit ids and the number of
removed paths first, then each candidate as path, line and rule number,
and a count per rule. With `--worktree` it searches the tracked files as
they are on disk, which is for use while rewording; the counts the pull
request reports are read from commits.

`--from` is given as a commit id, never a branch name: a branch moves,
and a `main` that is behind in one clone would add an earlier removal's
files to the lists. For this change it is the branch's merge base with
`main`, the removed count is 29, and the pull request records both so a
reviewer runs the same thing. If `main` is merged into the branch
afterwards the merge base moves: the base is then recomputed, and the
base run, the count and the record are redone. The run before merge, on
a trial merge with `main`, takes the id of `main`'s tip as `--from`,
and must again report 29 removed paths.

It reads a model as YAML, with the `yaml` package other scripts here
already use, and not through core's built loader: a script test that
needs a build passes locally and fails in a fresh checkout. What it
needs is the same in every layout the tree holds, 1.0 to 4.0: under
`model`, `object_types` with an `id` and a `name`, and `fact_types`
with an `id`, `roles` (each an `id` and a `player`) and `readings`. A
player written with an import's alias is read without the alias, and as
the object type's name where it is an id.

A model is a removed file named `*.orm.yaml`. The other removed files, a
split config, a manifest, mappings, a dbt project and pictures among
them, give rule 7 their names and nothing else. A removed model without
those keys is a refusal, exit 2, as one that is not YAML is. A model
that stays and cannot be read gives rule 6 no templates and is named in
the output: the tree keeps deliberately broken fixtures.

The script holds no word of the retired model: everything it searches
for comes from the revision it is given, which is also why it can be
committed. It exits 0 with no candidate, 1 with any, and 2 when it
cannot answer. There are four such refusals: a revision that is not
there, nothing removed between the two, a removed model that is not
YAML, and a removed model without the keys named above. It is a report, not a gate.
Coincidences stay in the tree and keep it at 1, and nothing in CI runs
it. Once the owner's history cleanup has removed the last commit that
holds the files, it can no longer answer for this removal, and says so.

Each candidate is read. It is one of three things. A line of this spec:
it is the record of the removal, it names two removed directories whose
names say nothing about the model, and rule 7 will list those lines for
as long as the script can run; they stay. Otherwise it is either a
description of the retired model, and is reworded or renamed, or a
coincidence, and is left: an invented trial company whose vocabulary
overlaps, an importer test whose id happens to match. The
pull request reports both counts for each of the seven. The verdicts are
not kept in the tree.

### The word search, and the three checks

The word search of the Scope is separate and is run by hand with
`git grep`, as four patterns: the domain word, in any case and as part
of a longer word; the brand-like name, the same way; the acronym as a
whole word in exact case; and the lower-case model file name built on
the acronym, which the third pattern does not match. The four are given
to the reviewer outside the repository.

"The three checks" below means these: the script, the word search, and
opening every tracked image.

## Should the removal wait for the replacement example? (resolved: no)

No. The owner chose on 2026-11-30 to remove first. The replacement, a
wholesale-supply model derived from a public benchmark schema, is
barwise-zsd, and its plan has design questions that need experiments.
The removal depends on none of them: a purpose-built fixture carries the
tests, and the guide's walkthrough is cut back to its generic steps
until the new example exists.

## Scope

In scope:

- When the change has landed, a search of the tracked tree for the
  retired example's domain word, for the brand-like name of its sibling
  dbt example, for the owner's team acronym as an exact-case word, and
  for the model file name built on that acronym shall match nothing.
- When the change has landed, the seven rules above shall return no line
  that describes the retired model, this spec's own lines aside.
- When the change has landed, every file in this plan's header, and every
  other file in which a candidate at the base was judged a description,
  shall have been read whole against the retired model, by the author
  and by an independent reviewer.
- When `removed-model-traces.mjs` is run twice with the same revisions,
  by anyone, it shall print the same candidates. When it cannot read
  what it was asked about, it shall exit 2 and not report "none".
- When the change has landed, every tracked image shall have been opened
  and looked at, and none shall show the retired model.
- When the test suite runs after each of the four commits, it shall
  pass, and `npm run ci:local` shall pass on each.
- When `splitModel` runs on the new split fixture, a test shall assert
  the outcome of each of the three branches that only the retired model
  reaches today, and `scripts/mutate.mjs` shall report CAUGHT for a
  mutation of each when it runs that test alone, without the drift
  comparison.
- When the pull request is about to merge, the word search and the
  script shall have been run again on its head merged with `main` as it
  then stands, and the word search over the lines each remote branch
  adds to its merge base with `main`.
- When `splitModel` runs on the split fixture, its output shall equal
  the project committed beside it, file for file, and a test shall fail
  on any difference.
- When `test-plan/cli-checks.sh` cannot find the model or config its
  split check needs, it shall fail, not skip.
- When a shape is carried today by the retired files alone among tracked
  models, a tracked fixture shall carry it afterwards, and a test shall
  fail if the fixture stops carrying it. The shapes are listed under
  Inventory.

Out of scope:

- Git history, forks, release tags and their built assets, and pull
  requests and comments on GitHub. All of them still carry what this
  removes. They belong to the owner-run cleanup; this plan changes the
  tree only.
- The replacement example and the guide's new walkthrough (barwise-zsd).
- Other branches. One that was opened before this change can add a line
  that names the retired example, and merging it later brings that back
  with no conflict. This plan can report them and cannot edit them:
  barwise-m1j lists what a sweep finds, for the owner.
- `trial/customers/C04-marketplace`. The owner ruled on 2026-11-30 that
  it stays: an invented company, written for this repository.

## Inventory

Measured at `ce4e9327`, by execution, in copies with the files moved
out. Counts of removed files and failing tests are measured. Counts of
describing lines are a floor, for the reason the Principle gives.

What is removed: 29 files.

| Location               | What                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `docs/`                | one model, the largest then tracked                                                                     |
| `examples/`            | one split config and the project generated from it: 1 manifest, 4 domains, 10 mappings                  |
| `examples/dbt-import/` | the whole directory: a dbt staging project of 2 files that nothing references, and a stale `.gitignore` |
| `docs/screenshots/`    | all nine images: eight show the model, and the ninth is third-party material (decision 4)               |

What fails without them.

| What                                                   | Fails how                                                                                | Verdict                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `core/tests/project/splitModel.test.ts`                | 1 test                                                                                   | reads the new split fixture, and asserts outcomes (WS1)                 |
| `mcp/tests/tools/split.test.ts`                        | the file, at import                                                                      | reads the new split fixture (WS1)                                       |
| `core/tests/verbalization/hyphenBindingCorpus.test.ts` | its premise: the corpus is empty                                                         | scans `test-plan/fixtures/` too; the showcase carries the reading (WS1) |
| `core/tests/mapping/referenceModePkType.test.ts`       | 1 inline snapshot, 2 of 3 rows                                                           | snapshot updated; the third row keeps the case covered (WS3)            |
| `cli/tests/dbtUniquenessRoundTrip.test.ts`             | 9 cases                                                                                  | three models leave the list; the split fixture joins it (WS1, WS3)      |
| `check:spec-touches`, and one script test of it        | another spec's `Touches:` names the retired project directory                            | that entry is dropped in the deleting commit (WS3)                      |
| `cli/tests/docs/gettingStartedDocs.test.ts`            | not by the deletion: by the README edit, if it removed the file's only `barwise` command | the README keeps one (WS2)                                              |

The first five rows are the only test files that fail across the twelve
packages when the files go. The gate in the sixth row is the one thing
outside them. The seventh was not measured that way: it fails on a doc
edit this plan makes, not on the deletion, and a review found it.

Shapes that only the retired files carry among the 92 tracked models
that load.

| Shape                                                                                 | Carried afterwards by                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Equality constraint                                                                   | the showcase fixture                                                      |
| Disjunctive mandatory constraint                                                      | the showcase fixture                                                      |
| Hyphen-bound reading                                                                  | the showcase fixture                                                      |
| Subset constraint over a pair of roles                                                | the split fixture, where it also crosses two contexts                     |
| Role names that are GUIDs                                                             | nothing: see below                                                        |
| Two UNIQUE shapes in the round-trip test                                              | the split fixture, joined to that test's list, which asserts both by name |
| A round trip of a UNIQUE in a model that imports another                              | the generated domains that have a UNIQUE, joined to that list             |
| Three branches of `core/src/project/splitModel.ts`                                    | the split fixture                                                         |
| Cross-domain references: a domain's `imports`, and ids qualified by an import's alias | the fixture's generated project, committed                                |
| The only project manifest `validate:examples` validates                               | nothing, until barwise-zsd (decision 5)                                   |

The two UNIQUE shapes, in the round-trip test's own description with
the referenced table left off: `1-column key: value:TEXT` (an entity
with a one-to-one to a text value besides its identifier) and
`1-column key: fk, key` (a uniqueness over a table's key and a
reference together). Neither the showcase nor the reviewer's scratch
fixture produces one today, and the test asserts only that each listed
model has some UNIQUE, so both could leave with every test green.

Cross-domain references are in the four retired domain files and in no
other tracked model. Eleven core test files sweep every tracked model
(the decode harnesses, the 4.0 writer, id storage, id remapping,
replay), and after the deletion none of them would see an import or a
qualified id again, with every one green. So the project that
`splitModel` makes from the split fixture is committed beside it: nine
small files, measured in workstream 1. The sweeps read its four domain
files; the manifest and the four mappings are there for the drift test
and the manual checklist.

GUID role names get no carrier. The importer that wrote them was fixed
and is pinned by its own test with its own input, no test reads the
retired files for them, and a fixture written to hold them would hold a
defect on purpose. Deleting the files leaves nothing for barwise-981's
acceptance criteria to correct (decision 7).

What names or describes it elsewhere.

| Kind                                              | At least                                                                                                 |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Files matching the domain word or brand-like name | 42: 16 specs, 10 tracker entries, the guide and three reference docs, the rest one or two lines each     |
| Files with a compound name of its                 | 10 that describe it; others match only an id form any imported model produces                            |
| Truncated role GUIDs                              | 4 sites: one source comment, two lines of one spec, one tracker title                                    |
| Comments in `core/src` describing its facts       | 5 files                                                                                                  |
| Unit tests built from its fact types              | 6 files                                                                                                  |
| Specs describing it with no name                  | 3 outside the 42, and passages inside several of the 16                                                  |
| Reading templates quoted with no player near      | 5 sites in one spec, two test files and one source comment                                               |
| Prose about the deleted pictures                  | one archived spec: a list of the nine by file name, and 6 later citations                                |
| The team acronym                                  | one test file (10 lines), one spec and one tracker entry citing a model file name, one spec about skills |

None of the specs to be reworded has a row in `spec-status-baseline.json`.
`correction-baseline.json` is another matter: its row ids are hashes of
whole paragraphs, so rewording a paragraph that holds a correction record
re-keys the row and drops its verdict. A one-word edit to each of two of
these specs did exactly that in a trial run.

## Target architecture

```
scripts/removed-model-traces.mjs              the seven rules, derived from two git revisions
scripts/tests/removed-model-traces.test.mjs   its tests, on a throwaway repository
test-plan/fixtures/split-fixture.orm.yaml     a small invented model, written to reach
                                              splitModel's branches
test-plan/fixtures/split-fixture.split.yaml   its split config, four contexts
test-plan/fixtures/split-project/             what splitModel makes of the two: a manifest,
                                              four domains, their mappings
test-plan/fixtures/constraints-showcase.orm.yaml
                                              gains an equality constraint, a disjunctive
                                              mandatory constraint and one hyphen-bound reading
```

The script's tests build a small git repository in a temporary
directory: one commit with an invented model and a picture, a second
that removes both and leaves a line of each of the seven kinds, plus
lines that must not match (a single ordinary word, a template another
model still uses, a base name another file still has). The first commit
also holds a YAML file that is not a model, removed with the rest. They
assert each rule finds its line and only its line, that the non-model
file gives names and no refusal, and each of the four refusals.
`scripts/mutate.mjs` is run on each rule.

The split fixture is written for the tests, not for a reader. A reviewer
built one in scratch, an invented conference of ten object types and
seven fact types, and measured it: it validates, splits into four valid
domains, reaches all three branches, and draws the cross-context subset
warning for both sides. Three of its four domains import another, and
qualified ids appear in them. What it must contain:

- an objectifying type that the config leaves out and that the first
  inference pass cannot place either, which takes a value type only it
  touches; leaving it out of the config is necessary and not sufficient;
- a preferred identifier whose constraint stays in its own domain;
- a fact type whose first role's context is outvoted by its others;
- a subset constraint over a pair of roles whose two sides land in
  different contexts;
- the two UNIQUE shapes named under Inventory. The scratch fixture has
  neither, so this part is new and is measured in workstream 1; if a
  shape cannot be added without losing one of the branches above, it
  goes in a second small fixture and the plan is amended to say so.

What the tests assert:

- **Outcomes of the split**, in core's split test, as a test of their
  own: where the outvoted fact type is homed, that the objectifying type
  is homed without a warning and is not among the inferred, that the
  identifier is kept, and the wording of the subset warning. Today's
  test asserts four domains and no errors, and three mutations of those
  branches pass it unnoticed. The mutations are run against this test
  alone, selected by name, and the record says which assertion failed:
  each of the three branches also changes the files written, so the
  drift comparison below would report CAUGHT for an outcome assertion
  that asserted nothing.
- **No drift**, in the same test: the files `splitModel` writes equal
  the committed project, and at least one committed domain has an
  import and a qualified id. A second generated project is one more
  entry in that test, which is where barwise-owi's drift test goes when
  the replacement example lands.
- **The two UNIQUE shapes**, in the round-trip test: the split fixture
  itself produces both, by their descriptions with the table name left
  off. Asserted on the fixture and not on the list as a whole, because
  until workstream 3 the retired models are still in the list and would
  supply both. The generated domains that the router writes a UNIQUE for
  join the list as well, and the test asserts that one of them imports
  another domain: without that, a later edit could leave every UNIQUE in
  the one domain that imports nothing. Two of the three models leaving it are domain
  files with imports, and the list's own heading says it holds every
  tracked model with a UNIQUE.
- **The showcase's shapes**, beside its goldens in
  `characterization/golden.test.ts`: the model holds an equality
  constraint and a disjunctive mandatory constraint. The goldens alone
  do not hold that, since a later edit that drops one regenerates them
  in the same commit. The hyphen-bound reading has its premise in the
  corpus test already.

## Alternatives considered

- **Finish at the word search**, or at the word search plus a list of
  compound names. The first and second plans. Both shown insufficient by
  review.
- **A longer inventory.** The obvious response to the second review, and
  the one this plan declines: an author who missed half the describing
  lines twice will miss some a third time. The definition replaces the
  list.
- **Split an invented trial company for the tests.** Measured on all
  twelve, with the contexts the trial already splits them by: none
  reaches the unassigned-objectifying-type branch, three reach the
  outvoted-first-role branch, one draws the cross-context subset warning.
  A fixture written for the purpose reaches all of them by construction.
- **Rewrite the guide's walkthrough around the fixture.** A model built
  to reach branches does not read as a business. The owner chose to cut
  the walkthrough back until the replacement lands.
- **A committed check that the words stay out.** It would hold the words
  or their hashes. A check that holds no words is possible, that every
  example model declares its origin, and was decision 2's alternative.
- **Rules as the definition, reopened whenever a reader finds a miss.**
  The plan through its fourth review, with a tripwire that sent it back
  each time. Three rounds each added a rule and found the next gap. The
  rules are now a floor and a reader finishes.
- **Split the fixture on the spot wherever a project is needed.** In the
  plan until its fifth review. It leaves no tracked model with a
  cross-domain reference, so the corpus sweeps lose that input.
- **Pin the matching in prose and keep the script outside the tree.**
  The plan as first reviewed. Two people writing five rules from a
  paragraph get two candidate lists, and "the checks are re-run" then
  has nothing identical to re-run.
- **A fixture holding GUID role names.** In the plan until its third
  review. Nothing would read it, and the open issue it was meant to
  reproduce is met by the deletion.
- **Edit the screenshots.** Cropping notes out of eight images leaves the
  model's shape in them. They are deleted.

## Workstreams

One pull request of four commits, in this order, on the branch that
already holds this plan. Each commit passes the suite and `ci:local`;
they are not offered as four pull requests, because the third is only
safe behind the first. The spec's Status changes in the first commit and
again in each after it, to say which workstreams are in: `audit:specs`
reports a spec that claims nothing built while files in its header
change, and would fail `ci:local` on commits 1 to 3 otherwise.

### 1. The script, the fixtures, and the tests that read them

Write `removed-model-traces.mjs` and its tests. Register the test file
in `expected-counts.json` and the script in `knip.json`'s entry list:
nothing else reaches it, and `knip` fails on an unreached file.

Write the split fixture and its config, and commit the project
`barwise project split` makes of them. Extend the showcase with the
three shapes and regenerate its five goldens with `UPDATE_GOLDEN=1`; a
trial run changed exactly those five. Store ids in the fixtures, or each
constraint draws a warning; the showcase stays a clean model, and its
validate golden still begins `0 error(s), 0 warning(s)`. The commit
message gives the diff this run produced, golden by golden, and a
changed golden that is not one of the showcase's stops the commit.

Repoint the two split tests and `cli-checks.sh` at the split fixture,
making a missing input a failure. Rewrite the core split test to assert
the four outcomes in one test and the absence of drift in another, and
run the three mutations against the first alone.
Add `test-plan/fixtures/` to the directories
`hyphenBindingCorpus.test.ts` scans and move its premise to the
showcase. Add the showcase's premise assertion beside its goldens. Add
the split fixture and the generated domains that have a UNIQUE to the
round-trip test's list, with the assertion that the fixture itself
produces both UNIQUE shapes, and mutate the fixture to see that
assertion fail.

The retired files are still present; `validate:examples`, the corpus
scans and the round-trip list still read them.

### 2. Docs and tool help text

Cut `ORM_PROJECT_GUIDE.md`'s walkthrough to the steps that hold for any
model, with one line saying a worked example is on its way (barwise-zsd).
Cut `MCP.md`'s sample `split_model` output down to the shape of a
result, with placeholder names and no warning text. As it stands it is a
copy of what the tool printed for the retired model, nothing checks it,
and its warning wording is already stale against the code; a sample
regenerated from the fixture would be the same unchecked copy, and would
put a model written to reach branches in front of users. Rewrite the
example in the split tool's `domains` description on `mcp` and in the
`vscode` manifest. Update `CLI.md` and the two test-plan documents,
pointing the "large model" manual check at a trial kernel and the
manual checklist's multi-file steps at the committed fixture project.

`examples/README.md` loses its section on the retired project. That
section holds the file's only `barwise` command, and
`gettingStartedDocs.test.ts` requires every document it scans to have
one, so the README keeps a real command for a model that stays, and that
test is run in this commit. The README also gains the section decision 2
needs, where a new example's origin is written. Add decision 2's
sentence to the root `CLAUDE.md`.

### 3. Delete

Remove the 29 files. In the same commit: drop the retired project
directory from the `Touches:` header of the one other spec that lists
it, since marking it deleted would write the name back; update the
round-trip list and the inline snapshot; and give
`scripts/validate-examples.sh` its comment and its closing line of
output, how many projects and how many models it validated (decision 5),
which from this commit reads zero projects. This spec's own header
already marks the screenshots directory as deleted, so
`check:spec-touches` passes with it gone. `ci:local` on this commit is
the check that the order holds.

Then, before anything is reworded, run the script with
`--from <base> --to HEAD --search <base>`, `<base>` being the merge
base's full id. That is each rule's count before the change, and a rule
that finds nothing there is broken. The files it names, with the files
in this plan's header, are the ones read whole in workstream 4.

### 4. Reword, then run the checks

Read each of those files whole, with the script's candidates and the
word search's as the starting points, and reword or rename everything
that describes the retired model: specs, dated records and release
notes, the deck, the skill, source comments, tracker entries, and the
unit tests built from its fact types, whose nouns become neutral ones.
`--worktree` shows what is left while the work is uncommitted. Replace
the acronym in the serializer test with a neutral project name and
reword the lines that cite the model file built on it. Replace truncated
GUIDs with made-up ones of the same form. In the archived layout spec,
the list of reference pictures goes, and each later citation describes
the layout pattern by its shape, with no file name and none of the
model's type names. A quoted reading template that only the retired model
used gets a new predicate of the same arity and shape, hyphen binding
included, in the source comment or test that quotes it. Where a unit
test builds sentences from such a template, the sentences it expects
change with the words and with nothing else, and the reviewer compares
each old expectation with its new one. Reword the tracker entries and repoint
the three of decision 3; barwise-981 gets a note that the deletion meets
its criteria, and closes in the tracker follow-up after merge.

Then rewrite `correction-baseline.json` with the writer and re-enter,
by hand and in this commit, the verdict of each row the rewording
re-keyed. Each reworded passage shall still say what it said. Commit,
then run the three checks on the commit; the counts in the pull request
are from that run.

Before merge, run the word search and the script again on a trial merge
of the head with `main` as it then stands. Fetch every remote branch
head and run the word search over the lines each adds to its merge base
with `main`: every unmerged branch still holds the retired files
themselves, so a search of whole branch heads matches on all of them and
tells nothing. What the sweep finds goes in the pull request, as a
comment, so the head that was checked is the head that merges.

## API and migration impact

- No package's public API changes. The split tool's `domains` description
  changes on two surfaces; the capability matrix is untouched.
- A reader of the guide loses the worked walkthrough until barwise-zsd
  lands. The commands and their explanation stay.
- `examples/dbt-import/` disappears. Nothing referenced it; `barwise
  import dbt` is without an example until the replacement adds one.
- Comments in eight `core/src` files are reworded, so the pull request
  names this spec for `check:spec-first`.
- One script is added under `scripts/`. No npm script, hook or CI step
  runs it.

## Open decisions (for review)

All nine are resolved. The owner resolved the first six on 2026-11-30,
in two rounds: before the plan was written, and after its second
review; and the last three on 2026-12-05, before the pull request
opened.

Before the plan: remove first and replace second; reword everything that
names or describes the example, dated records and release notes
included; scrub the team acronym everywhere; keep the invented
marketplace company; cut the guide's walkthrough back meanwhile.

1. **Where the split fixture comes from.** **Resolved (owner,
   2026-11-30): a small model written for the purpose**, as measured
   above. A trial kernel was the alternative; none of the twelve reaches
   every branch.
2. **Keeping it from coming back.** **Resolved (owner, 2026-11-30): one
   sentence in the root `CLAUDE.md` conventions**, "A new example model
   says, in its README entry, where its domain comes from: invented for
   this repository, or derived from a named public schema". It binds new
   examples only; the origin of each existing one is the owner's
   knowledge and is not asserted here. Models have no README entries
   today, the README tabulates transcripts only, so workstream 2 gives
   `examples/README.md` a section for them, empty until the first new
   example arrives. A comment at the top of the model file was tried in
   a draft of this plan and dropped: `rename`, `migrate` and the editing
   tools rewrite a file without its comments, and a generated model
   never has any. This is a document and not a mechanism, which
   `docs/adr/findings-close-by-mechanism.md` asks for: nothing turns red
   if a later example ignores the sentence. The check that would, that
   every example has an entry, needs the owner's record of the existing
   ones first, and is barwise-7qo.
3. **Four open tracker entries whose acceptance criteria name retired
   files.** **Resolved (owner, 2026-11-30): repoint them.** barwise-owi's
   drift test moves under barwise-zsd, for the project that replaces its
   subject; barwise-gfz and barwise-e4k point at the replacement example
   and say they wait on it. barwise-981 is the fourth, and decision 7
   reopens it.
4. **The ninth image.** **Resolved (owner, 2026-11-30): delete it with
   the other eight**, so the directory goes. It is a frame from a
   third-party tool's tutorial video, referenced only by an archived
   spec.
5. **`validate:examples` validates no project afterwards.** **Resolved
   (owner, 2026-11-30): accepted until barwise-zsd**, with a comment in
   the gate's script saying so. The core split test validates the
   fixture's project in process meanwhile. A comment is a document too:
   the gate stays green whether or not a project ever returns. So the
   script also prints how many projects and models it validated, and a
   run that validated no project says so in its output where today it
   says nothing. What holds it is barwise-zsd's acceptance criteria,
   which gain "its project manifest is under `examples/` and
   `validate:examples` validates it". Committing a small generated project under
   `examples/` now was the alternative.
6. **Personal traces a reviewer found that are not about the example.**
   **Resolved (owner, 2026-11-30): a separate small change, after this
   one.** A tracked local settings file holds a personal home path and a
   former project name, and the same path is in one document and eleven
   recorded eval logs. This plan does not touch them.
7. **barwise-981 cannot be repointed as decision 3 said.** The plan's
   third review showed why. The issue's importer half is fixed and
   pinned; what keeps it open is that the retired files still carry GUID
   role names, and its criteria accept "the affected fixtures are
   corrected". Repointing it at a new fixture built to carry such names
   gives it a criterion met only by undoing that fixture. **Resolved
   (owner, 2026-12-05): no such fixture; the issue's text is reworded, gets a note that the
   deletion meets its criteria, and closes in the tracker follow-up
   after merge.** The alternative is a new decision that verbalization
   should hide id-shaped role names, which is a feature and not this
   plan's.
8. **The fixture's generated project is committed.** Decision 5 turned
   down a generated project under `examples/`. This one is a test
   input under `test-plan/fixtures/`: the tests read it and the manual
   test plan opens it, no user-facing document shows it, and
   `validate:examples` still validates no project, as decided. It
   is here because the plan's fifth review found that no tracked model
   would otherwise hold a cross-domain reference. **Resolved (owner,
   2026-12-05): commit it, with the drift test.** The alternative is to record the lost
   coverage as accepted until barwise-zsd.
9. **No gate goes red if the example comes back.** The script is a
   report, the word search is run by hand, and
   `docs/adr/findings-close-by-mechanism.md` asks for a check wired
   into CI. One is possible: run the script in CI from a pinned
   `--from` and fail on a candidate that is not in a recorded list. It
   would need full history in CI's checkout and a list of every
   coincidence by location, and it stops answering the day the owner's
   history cleanup removes the pinned commit, which is the next step
   after this change. **Resolved (owner, 2026-12-05): no gate; the
   sweep before merge and barwise-m1j cover the weeks between.** It was
   put to the owner before the pull request opened, since it sets aside
   a rule of the repository.

## Amendments after the plan review

The review recorded in the header read this plan at `3c25f945` (`6ebbfb8a` before the rebase) and left
nine points. They were made with workstream 1 and not in a ninth round,
and they are listed so a reader can tell the reviewed plan from what
followed it.

- Rule 6 also matches a retired-only template with a placeholder left
  off, and its words between placeholders. A quoted fragment matched no
  rule.
- "A model that stays" is one at both revisions.
- Rule 1 also matches snake_case forms, and rule 4 subtype pairs.
- The round-trip test asserts that a listed generated domain both
  imports another and has a UNIQUE.
- Whole-file reading is for the header's files and for files with a
  candidate judged a description, not for every file with a coincidence.
- The non-goal about a drift test names the replacement example's.
- "The keys below" pointed at nothing; it says "named above".
- The sweeps read the four generated domains, not all nine files.
- Decision 9 is put to the owner before the pull request opens.

Found while building workstream 1:

- The assertion that a listed domain imports another had the fault the
  plan had already fixed for the UNIQUE shapes: asked of the whole list,
  the retired domains satisfied it, and removing the fixture's domain
  from the list left it green. It is asked of the fixture's generated
  domains.
- Rule 1's snake_case form is taken only from a name with an inner
  capital. Taken from every compound name, the rule matched 909 lines at
  the base where it now matches 54, nearly all of the difference in SQL
  that has nothing to do with the model.
- Rule 6's words between placeholders are searched as written, with no
  exemption for words a model that stays also uses. About 155 of the
  rule's 201 lines at the base are ordinary two- and three-word phrases.
  They are left in because some of those lines are tests built from the
  retired fact types, and a reader can pass over a coincidence faster
  than find a line a narrower rule would have hidden.
- Rule 7 applies "stays" the same way as rule 6, and takes nested removed
  directories as well as the top one. One nested pair is a path every
  dbt project has, and gives 42 of the rule's 149 lines.
- The script refuses in more cases than the four the plan names: a
  missing or unknown argument, both search options at once, git failing,
  an empty tree, and no text file to search. A removal with no model in
  it is answered, with a line saying rules 1 to 6 had nothing to look for.
- Run against the base with the 29 files taken out of a throwaway commit,
  the script gave 514 candidate lines in 166 files, no rule finding
  nothing: 54, 2, 4, 156, 27, 201 and 149 lines for rules 1 to 7. Each
  line a review of this plan had found by hand is among them. Workstream
  3 repeats the run on the real commit.
- The corpus test that lists the keys typed from a value type
  (`referenceModePkType.test.ts`) gained two rows: the fixture's Room,
  whose reference mode names its text value type, and the same entity in
  the generated domain. The full suite run before the first commit did
  not show it, because that test lists models with `git ls-files` and
  the fixture was not yet tracked; the run on the next commit did.
- Extending the showcase changed its five goldens and no other: 459
  lines added and one removed. The plan's trial run, with different
  additions, had given other numbers, which is why the plan left them to
  this run.

Found while rewording, in workstream 4.

- The files read whole were the 88 this header lists or that held a
  candidate judged a description, and the tracker by record: by the
  author while rewording, and then by six readers who had not written
  the change, each given the retired model from the base commit. Two
  specs the header named were read whole and needed no change
  (`dbt-alternate-uniqueness`, `objectified-key-identifier`), and left
  the header; two files that did change joined it.
- The readers found some thirty lines the rewording had missed or left
  half done, and no rule of the script can express most of them without
  matching hundreds of unrelated lines: one of the project's domain
  names used alone as an example flag value, a count that was only the
  model's (its fact types and constraints, its objectified fact types),
  two ordinary words of one of its readings beside a value type's name,
  a single entity name in backticks, and a snake_case example in the
  skill built from its vocabulary. Each was reworded where it stood.
- Renaming a test's nouns left its ids as the old names' initials in six
  test files. The ids were renamed to match; no expectation changed
  except the ids it quotes.
- Rewording a paragraph that holds a correction record re-keyed four
  rows of `correction-baseline.json`, two of them twice. Each verdict
  and note was carried to the new key by hand, and the writer's longer
  excerpts for rows this change does not touch were put back.

Found by the review of the finished change.

- The script refused a whole removal when one removed model had no
  `fact_types` key, which core's serializer leaves out when the list is
  empty. An absent list is now an empty one; a present key of the wrong
  type is still a refusal.
- `--worktree` does not search a file that is not yet added, and a
  fixture written to replace a removed model starts as one. The output
  now says how many such files there are.
- The script's copy of core's binding-hyphen pattern had a comment and
  no check. Its test now compares the two.
- The count of terms a rule searched for counted a repeated term twice.
- The command given for regenerating the fixture's project failed on the
  files already there. The instruction now says to delete the directory
  first.

A last `/code-review`, on the head that held those fixes, found five
more in the script. None changes a count recorded for this change.

- A removed directory that sat at the repository root was searched as
  its name and a slash, and then required a word's edge after the slash,
  so a path under it never matched. The edge is gone and a test holds it.
- `--from` took a branch name, which the header says it must not. A
  value that is not the start of the id it resolves to is refused.
- `--worktree` counted a staged deletion as an untracked file.
- Two gaps are stated in the script's header and not closed, since
  closing either changes what the recorded runs searched for: a removed
  directory named by its own name alone, and an objectifying entity type
  named with a player of the fact type it objectifies.

A third round, on that head, found five small points and none in the
removal. One is fixed: `validate-examples.sh` expanded an empty array
under `set -u`, which bash before 4.4 refuses, and the list of projects
is empty until the replacement lands. The owner chose on 2026-12-07 to
stop there, since each round's fixes had begun to supply the next
round's findings (barwise-q93); the other four are barwise-ub2.

The change sat unopened until 2026-12-23 and was then rebased onto a
`main` 656 commits further on. Three things followed. The commit that
cleared the dependency audit gate was dropped, since `main` had cleared
it its own way on 2026-12-11. The showcase's goldens were regenerated
against today's code. And `main` had gained four lines that named the
example (two specs, two tracker entries filed while working barwise-981
on files this change deletes), which are reworded in the last commit.
The counts recorded above are those of the first base; on the rebased
tree, after that rewording, the script reports 258 candidate lines in
133 files; the three new ones were each read and judged a coincidence.

## Risks and testing

- **A check passes for the wrong reason.** A search matches nothing when
  it is misspelled. The word search and each of the seven rules is run
  first on the base commit, where it must match, and its count there is
  reported beside its count on the branch. A rule that matches nothing
  at the base is a broken rule until shown otherwise.
- **Something describes the model and nobody finds it.** The residual
  risk, and it does not go to zero: five reviews of this plan each found
  a kind of line the one before had not. What is done about it is under
  "What counts as describing it?": a script two people can run, whole
  files read by two readers, and a reviewer told to look by any means.
  What is left is stated in the pull request, not rounded off.
- **It comes back by merge.** The checks are run on this change and on
  nothing after it; the script is a report and no gate holds the words.
  A branch opened earlier can carry a new line that names the retired
  example, and one known today does. The sweep before merge and
  barwise-m1j are what there is until the owner's history cleanup, which
  rewrites every branch.
- **The author's review is not a review.** On PR #1028 the author's own
  checks cleared work an independent reviewer then sent back
  (barwise-dv5), and two plans for this change repeated it: the author
  counted one screenshot of nine, then three describing tests of six.
  The pull request gets an independent review in which the script and the
  word search are re-run, not read from the author's report.
- **Coverage lost by deletion.** Core's statement coverage is 97.21% with
  the files absent against 97.22% present, and the whole difference is
  the three branches of `splitModel.ts`. The shapes table is the rest of
  what only the retired files gave, and each row names its new carrier
  or says why it has none.
- **Rewording changes meaning.** About seventy files are reworded. Each
  passage is compared with `git diff -w` and read in context by the
  independent reviewer, as for PR #1028.
- **Renamed test fixtures.** Changing the nouns in a unit test's inline
  model, or the predicate of a reading it quotes, changes the sentences
  the test expects, word for word and in no other way. A test that
  matched on a name would now match on the new one. Those tests are run
  before and after, and the reviewer compares each changed expectation
  with the one it replaced.
- **Dropped verdicts.** The corrections writer plants an unclassified row
  for each re-keyed record. A row left unclassified fails
  `audit:corrections`, so the gate catches a forgotten one; what it
  cannot catch is a verdict re-entered wrongly, and the reviewer compares
  each with the row it replaced.

## Non-goals

- Changing what `project split` does or how the mapper maps.
- The replacement example, its dbt twin, and the drift test for the
  replacement example's project (barwise-zsd, barwise-owi). The drift
  test for the fixture's project is in scope, above.
- Rewriting history, editing anything on GitHub, or changing settings.
