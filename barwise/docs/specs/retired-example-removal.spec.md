# The retired worked example leaves the tree: its files, its pictures, and every description of it

Status: Draft -- no workstream implemented
Created: 2026-11-30
Last-updated: 2026-11-30
Tracking: barwise-yfl
Touches: +barwise/test-plan/fixtures/split-fixture.orm.yaml,
+barwise/test-plan/fixtures/split-fixture.split.yaml,
+barwise/scripts/removed-model-traces.mjs,
+barwise/scripts/tests/removed-model-traces.test.mjs,
barwise/scripts/tests/expected-counts.json,
barwise/knip.json,
-barwise/docs/screenshots/,
barwise/packages/cli/tests/characterization/golden/,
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
barwise/docs/specs/dbt-alternate-uniqueness.spec.md,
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
barwise/docs/specs/objectified-key-identifier.spec.md,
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

**So the inventory is not the authority; the checks are.** Two reviews
each found describing lines the author had not. That is the sign of a
question the author's reading cannot settle, and the answer is not a
longer list. "Describes" is defined below by what a script can find
from the retired files themselves, and the work list is whatever that
script returns.

This spec does not name what it removes. Its `Touches:` header lists the
files it changes and, of what it deletes, only the screenshots
directory, whose name says nothing; the other deleted paths are left
out, since their names would say it. The tracker is changed too
(workstream 4, decision 3) and is not listed either: this branch changed
it to file the plan's own issues before the plan existed, and
`check:plan-review` reads the first change to a listed path as
implementation begun. The spec stays in the tree afterwards.

## What counts as describing it? (resolved: what the retired files' own facts find)

The retired files are read from git, at a commit that still has them,
and seven things are taken from them. A tracked line outside the retired
files is a candidate when it matches any of them.

1. One of the model's compound object type names: a name with an inner
   capital or an underscore. Whole word, case as written.
2. One of its fact type ids. Whole word, case as written.
3. The first eight hexadecimal characters of one of its role GUIDs, in
   either case. The tree quotes them truncated, so a search for whole
   GUIDs finds one file where there are four.
4. Every player of one of its fact types, together. For a fact type with
   two or more distinct players, a line is a candidate when it holds one
   player's name and every other distinct player's name is on that line
   or within three lines either side; each as a whole word, case as
   written. A name may carry one trailing digit, which is how a sentence
   numbers two roles. In a `.jsonl` file a line is a whole record and
   the window is that line. This is what finds a sentence that describes
   a fact without naming the model: a comment saying which entity plays
   which value type twice, a unit test built from one of its ternaries.
   A fact type whose roles are all played by one type has one name,
   which alone is an ordinary word. For it, a line is a candidate when
   it holds that name twice or more, a trailing digit allowed, and the
   words of one of its readings between the placeholders.
5. One of its readings with the players filled in, with and without the
   hyphen of a hyphen-bound reading. Any case, runs of whitespace as one
   space.
6. One of its reading templates as written, placeholders included, when
   no model that stays uses the same template. Tests and specs quote a
   reading this way with no player nearby, which rules 4 and 5 cannot
   see.
7. The base name of a removed file, when no file that stays has the same
   one, and the last two components of a removed directory's path. This
   finds prose about the deleted pictures, which nothing taken from the
   model can.

Rules 6 and 7 were added after the plan's third review, which found
lines of both kinds that the first five passed over; the trailing digit
and the one-player case of rule 4 after its fourth, which found a quoted
constraint sentence that numbers its two players.

**One script, so two people get one answer.**
`scripts/removed-model-traces.mjs --from <rev> [--to <rev>] [--search <rev>]`
takes "removed" to mean every path present at `--from` and absent at
`--to`, derives the seven lists from those files as git holds them, and
searches the tree of `--search` (by default `--to`) outside the removed
paths. It prints the two revisions as full commit ids and the number of
removed paths first, then each candidate as path, line and rule number,
and a count per rule.

`--from` is given as a commit id, never a branch name: a branch moves,
and a `main` that is behind in one clone would add an earlier removal's
files to the lists. For this change it is the branch's merge base with
`main`, the removed count is 29, and the pull request records both so a
reviewer runs the same thing.

The script holds no word of the retired model: everything it searches
for comes from the revision it is given, which is also why it can be
committed. It exits 0 with no candidate, 1 with any, and 2 when it
cannot answer: a revision that is not there, nothing removed between the
two, a removed model that does not parse. It is a report, not a gate.
Coincidences stay in the tree and keep it at 1, and nothing in CI runs
it. Once the owner's history cleanup has removed the last commit that
holds the files, it can no longer answer for this removal, and says so.

Each candidate is read. It is one of three things. A line of this spec:
it is the record of the removal, it names two removed directories whose
names say nothing about the model, and rule 7 will list those lines for
as long as the script can run; they stay. Otherwise it is either a
description of the retired model, and is reworded or renamed, or a
coincidence, and is left: an invented trial company that also has
customers and listings, an importer test whose id happens to match. The
pull request reports both counts for each of the seven. The verdicts are
not kept in the tree.

Ordinary single words from the model (a dozen or so, each used in a
hundred-odd unrelated files) are not searched for alone. Rule 4 is what
catches them when they are used together to describe one of its facts.

The word search of the Scope is separate and is run by hand with
`git grep`, as four patterns: the domain word, in any case and as part
of a longer word; the brand-like name, the same way; the acronym as a
whole word in exact case; and the lower-case model file name built on
the acronym, which the third pattern does not match. The four are given
to the reviewer outside the repository.

So there are three checks, and "the three checks" below means these: the
script, the word search, and opening every tracked image.

**Tripwire.** If a reviewer finds a line that describes the retired
model and none of the seven rules finds it, the definition is wrong, not
the line count. It is reopened before anything else is reworded.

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
  mutation of each.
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
- `trial/customers/C04-marketplace`. The owner ruled on 2026-11-30 that
  it stays: an invented company, written for this repository.

## Inventory

Measured at `ce4e9327`, by execution, in copies with the files moved
out. Counts of removed files and failing tests are measured. Counts of
describing lines are a floor, for the reason the Principle gives.

What is removed: 29 files.

| Location               | What                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `docs/`                | one model: 106 object types, 121 fact types                                                             |
| `examples/`            | one split config and the project generated from it: 1 manifest, 4 domains, 10 mappings                  |
| `examples/dbt-import/` | the whole directory: a dbt staging project of 2 files that nothing references, and a stale `.gitignore` |
| `docs/screenshots/`    | all nine images: eight show the model, and the ninth is third-party material (decision 4)               |

What fails without them.

| What                                                   | Fails how                                                     | Verdict                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `core/tests/project/splitModel.test.ts`                | 1 test                                                        | reads the new split fixture, and asserts outcomes (WS1)                 |
| `mcp/tests/tools/split.test.ts`                        | the file, at import                                           | reads the new split fixture (WS1)                                       |
| `core/tests/verbalization/hyphenBindingCorpus.test.ts` | its premise: the corpus is empty                              | scans `test-plan/fixtures/` too; the showcase carries the reading (WS1) |
| `core/tests/mapping/referenceModePkType.test.ts`       | 1 inline snapshot, 2 of 3 rows                                | snapshot updated; the third row keeps the case covered (WS3)            |
| `cli/tests/dbtUniquenessRoundTrip.test.ts`             | 9 cases                                                       | three models leave the list; the split fixture joins it (WS1, WS3)      |
| `check:spec-touches`, and one script test of it        | another spec's `Touches:` names the retired project directory | that entry is dropped in the deleting commit (WS3)                      |

Those five test files are the only failures across the twelve packages.
The gate in the last row is the one thing outside them.

Shapes that only the retired files carry among the 92 tracked models
that load.

| Shape                                                   | Carried afterwards by                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Equality constraint                                     | the showcase fixture                                                      |
| Disjunctive mandatory constraint                        | the showcase fixture                                                      |
| Hyphen-bound reading                                    | the showcase fixture                                                      |
| Subset constraint over a pair of roles                  | the split fixture, where it also crosses two contexts                     |
| Role names that are GUIDs                               | nothing: see below                                                        |
| Two UNIQUE shapes in the round-trip test                | the split fixture, joined to that test's list, which asserts both by name |
| Three branches of `core/src/project/splitModel.ts`      | the split fixture                                                         |
| The only project manifest `validate:examples` validates | nothing, until barwise-zsd (decision 5)                                   |

The two UNIQUE shapes, in the round-trip test's own description with
the referenced table left off: `1-column key: value:TEXT` (an entity
with a one-to-one to a text value besides its identifier) and
`1-column key: fk, key` (a uniqueness over a table's key and a
reference together). Neither the showcase nor the reviewer's scratch
fixture produces one today, and the test asserts only that each listed
model has some UNIQUE, so both could leave with every test green.

GUID role names get no carrier. The importer that wrote them was fixed
and is pinned by its own test with its own input, no test reads the
retired files for them, and a fixture written to hold them would hold a
defect on purpose. Deleting the files is the second arm of barwise-981's
acceptance criteria (decision 7).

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
test-plan/fixtures/constraints-showcase.orm.yaml
                                              gains an equality constraint, a disjunctive
                                              mandatory constraint and one hyphen-bound reading
```

The script's tests build a small git repository in a temporary
directory: one commit with an invented model and a picture, a second
that removes both and leaves a line of each of the seven kinds, plus
lines that must not match (a single ordinary word, a template another
model still uses, a base name another file still has). They assert each
rule finds its line and only its line, and each of the three refusals.
`scripts/mutate.mjs` is run on each rule.

The split fixture is written for the tests, not for a reader. A reviewer
built one in scratch, an invented conference of ten object types and
seven fact types, and measured it: it validates, splits into four valid
domains, reaches all three branches, and draws the cross-context subset
warning for both sides. What it must contain:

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

The tests assert what each produces: where the outvoted fact type is
homed, that the objectifying type is homed without a warning and is not
among the inferred, that the identifier is kept, and the wording of the
subset warning. Today's test asserts four domains and no errors, and
three mutations of those branches pass it unnoticed. The round-trip test
gains one assertion over its whole list: the two shapes, by their
descriptions with the table name left off, are each produced by some
listed model.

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
safe behind the first. The spec's Status changes in the last of them, so
it is never on `main` as a draft with a header this long: there the
spec audit would read any later change to a listed file as this spec's
subject having moved.

### 1. The script, the fixtures, and the tests that read them

Write `removed-model-traces.mjs` and its tests. Register the test file
in `expected-counts.json` and the script in `knip.json`'s entry list:
nothing else reaches it, and `knip` fails on an unreached file.

Write the split fixture and its config. Extend the showcase with the
three shapes and regenerate its five goldens with `UPDATE_GOLDEN=1`; a
trial run changed exactly those five. Store ids in the fixtures, or each
constraint draws a warning; the showcase stays a clean model, and its
validate golden still begins `0 error(s), 0 warning(s)`. The commit
message gives the diff this run produced, golden by golden, and a
changed golden that is not one of the showcase's stops the commit.

Repoint the two split tests and `cli-checks.sh` at the split fixture,
making a missing input a failure. Rewrite the core split test to assert
the four outcomes, and run the three mutations. Add
`test-plan/fixtures/` to the directories `hyphenBindingCorpus.test.ts`
scans and move its premise to the showcase. Add the split fixture to the
round-trip test's list, with the assertion that both UNIQUE shapes are
produced by some listed model, and mutate the fixture to see that
assertion fail.

The retired files are still present; `validate:examples`, the corpus
scans and the round-trip list still read them.

### 2. Docs and tool help text

Cut `ORM_PROJECT_GUIDE.md`'s walkthrough to the steps that hold for any
model, with one line saying a worked example is on its way (barwise-zsd).
Regenerate `MCP.md`'s sample output from a real run on the split fixture;
the warning wording there is already stale against the code. Rewrite the
example in the split tool's `domains` description on `mcp` and in the
`vscode` manifest. Update `CLI.md`, `examples/README.md` and the two
test-plan documents, pointing the "large model" manual check at a trial
kernel. The manual checklist's multi-file steps open a project the
tester makes on the spot, with the same `project split` command
`cli-checks.sh` runs on the split fixture, since no project is committed
under `examples/` until barwise-zsd. Add decision 2's sentence to the
root `CLAUDE.md`.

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
that finds nothing there is broken.

### 4. Reword, then run the checks

Run the script and the word search on the branch, read every candidate,
and reword or rename each one that describes the retired model: specs,
dated records and release notes, the deck, the skill, source comments,
tracker entries, and the unit tests built from its fact types, whose
nouns become neutral ones. Replace the acronym in the serializer test
with a neutral project name and reword the lines that cite the model
file built on it. Replace truncated GUIDs with made-up ones of the same
form. In the archived layout spec, the list of reference pictures goes,
and each later citation describes the layout pattern by its shape, with
no file name and none of the model's type names. Quoted reading
templates become the showcase's invented hyphen-bound reading. Reword
the tracker entries and repoint the three of decision 3; barwise-981
gets a note that the deletion meets its criteria, and closes in the
tracker follow-up after merge.

Then rewrite `correction-baseline.json` with the writer and re-enter,
by hand and in this commit, the verdict of each row the rewording
re-keyed. Each reworded passage shall still say what it said. Then run
the three checks.

## API and migration impact

- No package's public API changes. The split tool's `domains` description
  changes on two surfaces; the capability matrix is untouched.
- A reader of the guide loses the worked walkthrough until barwise-zsd
  lands. The commands and their explanation stay.
- `examples/dbt-import/` disappears. Nothing referenced it; `barwise
  import dbt` is without an example until the replacement adds one.
- Comments in seven `core/src` files are reworded, so the pull request
  names this spec for `check:spec-first`.
- One script is added under `scripts/`. No npm script, hook or CI step
  runs it.

## Open decisions (for review)

One is open, the seventh, and work proceeds on its default. The owner
resolved the first six on 2026-11-30, in two rounds: before the plan was
written, and after its second review.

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
   knowledge and is not asserted here. This is a document and not a
   mechanism, which `docs/adr/findings-close-by-mechanism.md` asks for:
   nothing turns red if a later example ignores the sentence. The check
   that would, that every example declares an origin, needs the owner's
   record of the existing ones first, and is barwise-7qo.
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
   gives it a criterion met only by undoing that fixture. Recommend:
   **no such fixture; the issue's text is reworded, gets a note that the
   deletion meets its criteria, and closes in the tracker follow-up
   after merge.** The alternative is a new decision that verbalization
   should hide id-shaped role names, which is a feature and not this
   plan's. Default if the owner does not say otherwise before the
   tracker follow-up: the recommendation.

## Risks and testing

- **A check passes for the wrong reason.** A search matches nothing when
  it is misspelled. The word search and each of the seven rules is run
  first on `main`, where it must match, and its count there is reported
  beside its count on the branch. A rule that matches nothing on `main`
  is a broken rule until shown otherwise.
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
  model changes no assertion, but a test that matched on a name would now
  match on the new one; those tests are run before and after.
- **Dropped verdicts.** The corrections writer plants an unclassified row
  for each re-keyed record. A row left unclassified fails
  `audit:corrections`, so the gate catches a forgotten one; what it
  cannot catch is a verdict re-entered wrongly, and the reviewer compares
  each with the row it replaced.

## Non-goals

- Changing what `project split` does or how the mapper maps.
- The replacement example, its dbt twin, and the drift test for a
  generated project (barwise-zsd, barwise-owi).
- Rewriting history, editing anything on GitHub, or changing settings.
