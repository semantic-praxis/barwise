# The retired worked example leaves the tree: its files, its pictures, and every description of it

Status: Draft -- no workstream implemented
Created: 2026-11-30
Last-updated: 2026-11-30
Tracking: barwise-yfl
Touches: barwise/docs/screenshots/,
barwise/docs/ORM_PROJECT_GUIDE.md,
barwise/docs/MCP.md,
barwise/docs/CLI.md,
barwise/examples/README.md,
barwise/test-plan/fixtures/constraints-showcase.orm.yaml,
+barwise/test-plan/fixtures/split-fixture.orm.yaml,
+barwise/test-plan/fixtures/split-fixture.split.yaml,
barwise/test-plan/cli-checks.sh,
barwise/test-plan/README.md,
barwise/test-plan/vscode-checklist.md,
barwise/packages/cli/tests/characterization/golden/,
barwise/packages/cli/tests/dbtUniquenessRoundTrip.test.ts,
barwise/packages/core/tests/project/splitModel.test.ts,
barwise/packages/core/tests/mapping/referenceModePkType.test.ts,
barwise/packages/core/tests/verbalization/hyphenBindingCorpus.test.ts,
barwise/packages/core/tests/serialization/ProjectSerializer.test.ts,
barwise/packages/core/src/mapping/constraintRouting.ts,
barwise/packages/core/src/model/identification.ts,
barwise/packages/core/src/model/ReadingOrder.ts,
barwise/packages/core/src/model/valueDomain.ts,
barwise/packages/mcp/src/tools/split.ts,
barwise/packages/mcp/tests/tools/split.test.ts,
barwise/packages/vscode/package.json,
barwise/vitest.shared.ts,
barwise/correction-baseline.json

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
barwise-zsd tracks its successor) made its finish line a search for the domain word. An independent review
showed the search passing with seven screenshots of the model still in
the tree, and with specs, unit-test fixtures and source comments that
describe the model by its entity and fact names without the word. The
divergence is where the mechanism is bypassed: a picture has no text, and
a description need not use the name. So this plan has three checks, not
one, and the second and third are what the first cannot see.

This spec does not name what it removes, and its `Touches:` header lists
no deleted file whose name would. The spec stays in the tree afterwards.
What is removed is described by location under Inventory.

## Should the removal wait for the replacement example? (resolved: no)

No. The owner chose on 2026-11-30 to remove first. The replacement, a
wholesale-supply model derived from a public benchmark schema, is
barwise-zsd, and its plan has design questions the review opened that
need experiments before they are answered. The removal does not depend on
any of them, because nothing that tests the split has to be the thing the
guide teaches from: a purpose-built fixture carries the tests, and the
guide's walkthrough is cut back to its generic steps until the new
example exists.

## Scope

In scope:

- When the change has landed, a search of the tracked tree for the
  retired example's domain word, for the brand-like name of its sibling
  dbt example, for the owner's team acronym as a word, and for the model
  file name built on that acronym shall match nothing.
- When the change has landed, a search of the tracked tree for the
  retired model's compound object type names, its fact type ids and its
  role GUIDs shall match no line that describes the retired model.
- When the change has landed, every tracked image shall have been looked
  at, and none shall show the retired model.
- When the test suite runs after the change, the five test files that
  fail today with the retired files absent shall pass, against a fixture
  under `test-plan/fixtures/`.
- When `splitModel` runs on that fixture, every branch of
  `core/src/project/splitModel.ts` that only the retired model reaches
  today shall be reached.
- When `test-plan/cli-checks.sh` cannot find the model or config its
  split check needs, it shall fail, not skip.
- When a tracked model carries a shape that only the retired files carry
  today among tracked models (equality, disjunctive mandatory, a
  hyphen-bound reading), a tracked fixture shall carry it afterwards, and
  `hyphenBindingCorpus.test.ts`'s premise shall hold on a non-empty list.

Out of scope:

- Git history, forks, release tags and their built assets, and pull
  requests and comments on GitHub. All of them still carry what this
  removes. They belong to the owner-run cleanup; this plan changes the
  tree only.
- The replacement example and the guide's new walkthrough (barwise-zsd).
- `trial/customers/C04-marketplace`. The owner ruled on 2026-11-30 that
  it stays: an invented company, generated for this repository.

## Inventory

Measured at `ce4e9327`. By execution, in a copy with the files moved out.

What is removed: 28 files.

| Location               | What                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `docs/`                | one model, 106 object types                                                                             |
| `examples/`            | one split config and the project generated from it: 1 manifest, 4 domains, 10 mappings                  |
| `examples/dbt-import/` | the whole directory: a dbt staging project of 2 files that nothing references, and a stale `.gitignore` |
| `docs/screenshots/`    | eight of the nine images; the ninth shows an unrelated diagram                                          |

What fails without them: five test files, and nothing else across the
twelve packages.

| Test file                                              | Fails how                        | Verdict                                                           |
| ------------------------------------------------------ | -------------------------------- | ----------------------------------------------------------------- |
| `core/tests/project/splitModel.test.ts`                | 1 test                           | reads the new split fixture                                       |
| `mcp/tests/tools/split.test.ts`                        | the file                         | reads the new split fixture                                       |
| `core/tests/verbalization/hyphenBindingCorpus.test.ts` | its premise: the corpus is empty | scans `test-plan/fixtures/` too; the showcase carries the reading |
| `core/tests/mapping/referenceModePkType.test.ts`       | 1 inline snapshot, 2 of 3 rows   | snapshot updated; the third row keeps the case covered            |
| `cli/tests/dbtUniquenessRoundTrip.test.ts`             | 9 cases                          | three models leave the list                                       |

What names or describes it elsewhere.

| Kind                                                  | Where                                                                                                 | Verdict                                       |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Files matching the domain word or the brand-like name | 42                                                                                                    | reworded or repointed                         |
| Files using one of its 69 compound object type names  | 14, of which 4 use only an id form any imported model produces                                        | the 10 that describe it are reworded          |
| Lines describing it with neither                      | three specs outside the 42, three unit-test fixtures, two source comments (one quotes a role GUID)    | reworded; fixtures renamed to neutral nouns   |
| The team acronym                                      | one test file (10 lines), one spec citing a model file name, one tracker entry, one spec about skills | reworded                                      |
| Gates that pass with the files simply deleted         | nine, `validate:examples` and `test:cli-checks` among them                                            | no gate would have caught a half-done removal |

The 16 specs among the 42 that mention the retired example carry no row
in `spec-status-baseline.json`, so rewording them does not move that
ratchet. One row in `correction-baseline.json` quotes it in a verdict
note.

## Target architecture

```
test-plan/fixtures/split-fixture.orm.yaml     a small invented model, written to reach
                                              splitModel's branches
test-plan/fixtures/split-fixture.split.yaml   its split config, four contexts
test-plan/fixtures/constraints-showcase.orm.yaml
                                              gains equality, disjunctive mandatory and one
                                              hyphen-bound reading: "one of every constraint
                                              type", as test-plan/README.md already says
```

The split fixture is written for the tests, not for a reader. It has an
objectifying type that its config leaves unassigned, a preferred
identifier whose constraint stays in its own domain, a fact type whose
first role's context is outvoted, and a subset constraint whose two sides
land in different contexts. Those are the four things the retired model
gave the split tests, the first three by `splitModel.ts` lines 273, 430
and 698-699 and the fourth by the warning the MCP reference documents.

The three checks, and who runs them.

```
check 1  word search          domain word, brand-like name, acronym as a word, the model file name
check 2  vocabulary search    the retired model's compound object type names, fact type ids, role GUIDs
check 3  images               every tracked image opened and looked at
```

The vocabulary for check 2 is extracted from the retired model before it
is deleted and kept outside the repository, since a list of its names in
the tree would be a description of it. None of the three is a committed
gate, for the same reason. Each is run by the author before the pull
request opens and again by an independent reviewer before a verdict, and
the pull request reports the counts.

## Alternatives considered

- **Finish at the word search.** The first plan's finish line. Shown
  insufficient by review, as above.
- **Use an invented trial company as the split fixture.** Twelve are in
  `trial/customers/`, about 60 object types each. A split of one would be
  valid and would not be known to reach the three branches; that would be
  found by measuring, and a kernel is generated, so it cannot be edited to
  reach them. Open decision 1.
- **Keep the guide's walkthrough by rewriting it around the fixture.** A
  fixture built to reach branches does not read as a business, and a
  walkthrough that teaches from it would teach the wrong thing. The owner
  chose to cut the walkthrough back until the replacement lands.
- **A committed check that the words stay out.** It would have to hold
  the words, or their hashes, and the hashed form still tells a reader
  what to look for. Open decision 2 proposes a convention instead.
- **Edit the screenshots.** Cropping notes out of eight images leaves the
  model's shape in them. They are deleted.

## Workstreams (each independently shippable)

One pull request, four commits in this order, the suite green after each.

### 1. Fixtures, and the tests that read them

Write the split fixture and its config. Extend the showcase fixture with
an equality constraint, a disjunctive mandatory constraint and a
hyphen-bound reading, and regenerate its five goldens with
`UPDATE_GOLDEN=1`; the diff shall show those additions and nothing else.
Repoint the two split tests and `cli-checks.sh` at the split fixture,
making a missing input a failure. Add `test-plan/fixtures/` to the
directories `hyphenBindingCorpus.test.ts` scans and move its premise to
the showcase. Confirm by coverage that the three `splitModel.ts` branches
are reached by the fixture alone. The retired files are still present,
and nothing that executes reads them except the two corpus lists.

### 2. Docs and tool help text

Cut `ORM_PROJECT_GUIDE.md`'s walkthrough to the steps that hold for any
model, with one line saying a worked example is on its way (barwise-zsd).
Regenerate `MCP.md`'s sample output from a real run on the split fixture;
the warning wording there is already stale. Rewrite the example in the
split tool's `domains` description on `mcp` and in the `vscode` manifest.
Update `CLI.md`, `examples/README.md` and the two test-plan documents,
pointing the "large model" manual check at a trial kernel.

### 3. Delete

Remove the 28 files. Update the two corpus lists and the inline snapshot.
Before this commit, compare what `dbtUniquenessRoundTrip.test.ts`'s three
retiring models contribute with what the remaining ones do, as was done
for PR #1028, and say in the pull request what, if anything, only they
gave.

### 4. Reword, then run the three checks

Reword every place found by checks 1 and 2: the specs, the dated records
and release notes, the deck, the skill, the source comments, the tracker
entries, the corrections-baseline note, and the unit-test fixtures that
borrow the model's names. Replace the acronym in the serializer test with
a neutral project name and reword the lines that cite the model file
built on it. Each reworded passage shall still say what it said. Then run
the three checks and require the stated results.

## API and migration impact

- No package's public API changes. The split tool's `domains` description
  changes on two surfaces; the capability matrix is untouched.
- A reader of the guide loses the worked walkthrough until barwise-zsd
  lands. The commands and their explanation stay.
- `examples/dbt-import/` disappears. Nothing referenced it; `barwise
  import dbt` is without an example until the replacement adds one.
- Four comments in `core/src` are reworded, so the pull request names
  this spec for `check:spec-first`.

## Open decisions (for review)

Resolved by the owner on 2026-11-30: remove first and replace second;
reword everything that names or describes the example, dated records and
release notes included; scrub the team acronym everywhere; keep the
invented marketplace company; cut the guide's walkthrough back meanwhile.

1. **Where the split fixture comes from.** Recommended: a small model
   written for the purpose, so that each branch it must reach is reached
   by construction and a comment in the fixture says which part reaches
   which. The alternative is a trial kernel with a split config: no new
   model to write, realistic size, and no way to make it reach a branch
   it happens to miss.
2. **Keeping it from coming back.** Recommended: one sentence in the root
   `CLAUDE.md` conventions, "Every example model says where its domain
   comes from: invented for this repository, or derived from a named
   public schema", and a column saying so in `examples/README.md`. A
   session that needs an example imitates the ones it finds; the sentence
   covers the case where it invents a domain anyway. The alternative is
   nothing written down.
3. **Single-word names.** Fourteen of the retired model's distinctive
   names are ordinary words, and 143 files use at least one of them, most
   for unrelated reasons. Recommended: a hit is in scope when its
   sentence is about the retired model, and the pull request reports how
   many hits were read and how many were reworded. The alternative,
   renaming every use, would touch unrelated examples and tests to no
   purpose.
4. **The quoted role GUID.** One source comment quotes a GUID from the
   retired model as an example of an imported role name. Recommended:
   replace it with a made-up GUID of the same form. The alternative
   describes the form in words and drops the example.

## Risks and testing

- **A check passes for the wrong reason.** A search matches nothing when
  it is misspelled. Each of checks 1 and 2 is run first on `main`, where
  it must match, and its count there is reported beside its count on the
  branch.
- **The author's review is not a review.** On PR #1028 the author's own
  checks cleared work an independent reviewer then sent back
  (barwise-dv5), and the first plan for this change repeated it: its
  author counted one screenshot of nine. The plan and the pull request
  each get an independent review, and checks 1 to 3 are re-run by that
  reviewer, not read from the author's report.
- **Coverage lost by deletion.** Core's line coverage is 97.21% with the
  files absent against 97.22% present, so no threshold is at risk; the
  loss is three branches of `splitModel.ts` and the shapes named under
  Scope, each of which a requirement above pins. Whatever else only the
  retired model reached is found by the same measurement in WS1 and
  reported.
- **Rewording changes meaning.** About sixty files are reworded. Each
  passage is compared with `git diff -w` and read in context by the
  independent reviewer, as for PR #1028.
- **Renamed test fixtures.** Changing the nouns in a unit test's inline
  model changes no assertion, but a test that matched on a name would now
  match on the new one; those tests are run before and after.
- **Regenerated goldens.** Five change, by the regenerator, with the
  reason in the commit.

## Non-goals

- Changing what `project split` does or how the mapper maps.
- The replacement example, its dbt twin, and the drift test for a
  generated project (barwise-zsd, barwise-owi).
- Rewriting history or editing anything on GitHub.
