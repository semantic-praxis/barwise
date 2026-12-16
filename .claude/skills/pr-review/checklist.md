# Checklist: the barwise invariants CI cannot check

Everything `npm run ci:local` runs is excluded here by construction;
`.github/workflows/ci.yml` owns that list and CI will report it. What
remains is judgment, grouped by what the diff touches. Which groups
apply is not chosen by hand: `npm run pr:risk -- --base
origin/<the PR's base branch>` lists the groups the
diff triggers, with their files, and the groups no path can detect,
which apply to every PR (`pr-review` section 3). Run those, and say in
the review which ran. Each item is a test to apply, followed by the authority it
comes from. This file is the single owner of these items: the
`pr-review` skill runs it and the `pr-creation` skill treats it as the
output specification for the PR body (spec:
`docs/specs/pr-skills.spec.md`).

## Every PR

- The failure modes in the root `REVIEW.md` ("Always check") were run.
  That file owns them because the Claude Code Review service reads it
  and not this one; they are the defect classes reviews here found most
  often between 2026-09-23 and 2026-10-23; four of the eight appear
  nowhere below and the rest only in part. Authority: `docs/specs/review-md.spec.md`.
- The spec workstream is named, and the spec's `Status` header says
  what this PR ships. `audit:specs --check` guards only the claim of
  no implementation (barwise-912). Authority: `spec-writer` skill.
- A tracking issue exists; the PR does not close it, and says the
  closure follows after merge. `check:tracker-closes` fails a diff that
  closes any issue while changing files outside `.beads/`; it cannot
  tell which issue is the PR's own, so a tracker-only PR that closes the
  wrong issue is still the reviewer's to catch. Authority: `steward`
  skill, section 5.
- Every number in the body has the command that produced it, and
  re-running the command gives that number. Authority:
  `pr-creation`, section 4.3.
- Each fact the PR states -- a count, a status, a list, a behaviour --
  is written in one place and pointed to from the others. A copy that
  has to stay is either current, or a snapshot that says when it was
  taken; an undated copy of an old value is the defect. Authority:
  `pr-creation`, section 1.
- The reading guide accounts for every changed file, as spine or as a
  fallout pattern; a file it cannot place is a scope question.
  Authority: `pr-creation`, section 4.2.
- The Session review section is present; each entry names its
  landing or says it landed nowhere and why; a repeat names the ledger
  issue. Authority: `session-review` skill.
- No emoji in prose, and no model identifier in commit or PR prose.
  The harness-mandated footer and `Co-Authored-By` trailer are the
  exceptions: the repo tolerates the first, and the second is where a
  model name belongs. Authority: root `CLAUDE.md` conventions; the
  harness rule on model identity.
- The branch is on current `main` and carries no merge markers.
- A body line starting `Opened-without-review:` quotes an instruction
  the owner gave. The opening guard takes the line on trust, because
  nothing can tell a session's words from the owner's (barwise-4q0), and
  a pull request opened that way has had no review before this one.
  Authority: `docs/adr/review-policy.md#review-before-open`.
- **Each negative the PR or its session review reports names its
  positive control**: what would have had to be true for a positive to
  be observable, and whether it was. "No review appeared", "the
  request never registered", "nothing failed" and "0 findings" pass
  only with that line beside them; a mutation caught, a probe that went
  red, or an enabled feature is the usual control. Without it, the
  negative is reported as "not observed" or taken out. Authority: root
  `CLAUDE.md`, a reported negative names its positive control
  (barwise-1043).
- **A change to a shared function names each caller, and why the change
  is right for that caller.** A function two writers share changes for
  both of them. Removing `source_context` from the object type writer
  the 3.0 and 4.0 writers share was right for 4.0 and dropped a field
  the 3.0 writer still had to write (PR #900's session review).
  Authority: root `CLAUDE.md`, orthogonality. In this group rather
  than the function group below, because a body-only change to an
  existing shared function triggers no heading.
- **A second review that finds a new case in the same function asks
  whether the function answers a question it cannot.** Each round's fix
  for one case, followed by the next round's case, is the sign of a
  question the inputs do not settle. Four passes on the kind filter for
  shared 3.x ids ended when the owner chose to list the candidates
  instead of guessing among them (PR #902). Stop and name the question
  rather than patch a fifth case. Authority: root `CLAUDE.md`, define
  errors out of existence; `spec-writer` skill, sensemaking. In this
  group because its trigger is the review history, not the diff.

## When a surface changed (CLI, MCP, VS Code)

- The capability matrix in the root `CLAUDE.md` changed in the same
  commit; an unmarked gap is a bug. `docs/CLI.md` documents every
  command.
- `--artifacts` is not on a production command. Authority:
  `docs/specs/artifact-resolution-parity.spec.md`.
- Tests for the capability assert the capability, not a limitation.
  Authority: `assertion-audit` skill.

## When `@barwise/core` changed

- Nothing non-deterministic entered core: no I/O, clock, randomness,
  or network. `npm run purity` checks imports; `Date.now()` and
  `Math.random()` are judgment. Authority: root `CLAUDE.md`, design
  principles.
- A public-API change was followed by a full `npm run build` and the
  downstream packages compile against the new `dist`, not the old.
- A metamodel or serialization change bumps or handles
  `schemaVersion`.
- **A new `conceptual` row in `core/schemas/orm-model.property-classes.json`
  is checked against whether the serializer could recompute it.** If the
  value follows from the rest of the model (a table, a column, DDL, a
  rendered diagram), it is derived output and does not belong in the
  schema at all. The core test fails an unclassified slot but passes a
  wrongly classified one, so this half is review's. Authority:
  `docs/adr/metamodel-evolution-policy.md#recompute-derived`.
- **A new or widened validation rule checks a state construction could
  refuse instead.** `validation/rules/structural.ts` and
  `validation/rules/population/structural.ts`
  carry fourteen rule ids re-checking what a stricter builder would
  rule out (`core-branching-load.spec.md`); a fifteenth is the same
  defect wearing a rule id, not more coverage. Ask whether the check
  belongs in the constructor before adding it as a rule. Same item as
  "a failure the callee can rule out is not exported to its callers"
  below, seen from the rule side. Authority: root `CLAUDE.md`, define
  errors out of existence.

## When a type was introduced, or a field's type chosen

The question this group asks is whether a type states what the code
already knows. Every item below is a defect that has actually occurred
here, and none of them fails a build today.

- **A closed set is a union, not `string`.** If any code compares the
  value against string literals, its type should be the union of those
  literals. `Diagnostic.ruleId` was `string` over 76 known values, and
  the breaking-level classifier string-matched prose the diff wrote
  until the two silently diverged. Authority:
  `docs/specs/closed-sets-as-unions.spec.md`; barwise-946.
- **A generic container names its domains, or says why it cannot.**
  `Record<string, string>` where both the keys and the values have
  knowable domains is the population-tuple defect: a fact instance
  accepts a key that is no role of its fact type and a value outside
  its player's declared type, and nothing reports either. Where the
  domain is runtime data a type genuinely cannot carry it, and the
  enforcement belongs in the constructor instead -- say which case this
  is. Authority: barwise-945.
- **An optional field the constructor guarantees is not optional, and a
  fallback for a state the constructor forbids is dead code.**
  `Constraint.id` is optional though `FactType` mints one for every
  constraint, so the serializer branches on a case that cannot occur;
  `RelationalMapper` computes a reference-mode fallback inside a branch
  where an entity always has one. Authority:
  `docs/specs/core-branching-load.spec.md`, Evidenced sites.
- **A consumer's parameter names what it consumes, not what its caller
  holds.** Widening a parameter to `Diagnostic<string>` to admit a
  caller is the wrong direction; a formatter that reads `severity` and
  `message` should ask for those two fields. Authority:
  `docs/specs/closed-sets-as-unions.spec.md`, WS2.
- **A surface extending a core set declares its own registry**, and
  core does not learn the surface's identifiers. Authority: same, WS2.
- **A result whose fields depend on a flag is a union, not a record
  with optionals.** `{ success: boolean; ast?: ...; error?: string }`
  makes every reader test the flag and then the field, and lets a
  success carry no `ast`. `MergeValidationResult` (`diff/ModelMerge.ts`)
  has that shape: it pairs `isValid: boolean` with
  `model: OrmModel | null`, so
  `cli/src/commands/merge.ts` checks both for one fact. `MigrationPlan` (`schemaVersion.ts`) is
  the shape to copy: `ok: true` carries `steps`, `ok: false` carries
  `reason`, and neither arm is optional. Authority: root `CLAUDE.md`,
  define errors out of existence; `closed-sets-as-unions.spec.md` for
  the same move on string sets.
- **Two id spaces that flow through one `string` meet at a typed
  boundary; nothing else earns a brand.** Where the diff can pass a
  value from one space where another is accepted with no type between
  them (a model id and a NORMA id in `@barwise/formats`), the boundary
  gets a branded type with one conversion owner. A brand on every id
  catches only the cross-kind confusion parameter names already
  separate, misses the same-kind swap (`subtypeId` for `supertypeId`)
  that has consequences, and breaks every id literal in the tests.
  Authority: `docs/specs/model-graph-and-id-spaces.spec.md`, "Should
  we brand all ids?" (a draft; its resolution is measured with a `tsc`
  probe rather than argued).

## When a module, function, or interface was introduced, or a signature widened

The question this group asks is whether the reader pays less after the
change than before. CLAUDE.md's shared vocabulary is descriptive, not a
gate: "shallow" is not a finding until the item names what the reader
now holds, guards, or learns that they did not have to.

- **The interface is smaller than what it hides.** Read the signature,
  then the body. A wrapper that forwards its parameters, a method that
  passes through to the one it calls, a helper whose parameter list is
  its whole implementation, or a field added to a type for a question
  that type does not answer: each adds an interface to learn and
  removes nothing to think about. Hanging `corrections` on
  `DraftModelResult` was rejected on exactly this test, and so was a
  mock `LlmClient` seam that would have existed only for a test.
  Authority: root `CLAUDE.md`, deep versus shallow modules;
  `docs/specs/pipeline-observability.spec.md`;
  `docs/specs/offline-eval-rehearsal.spec.md`.
- **A failure the callee can rule out is not exported to its
  callers.** A `T | undefined` return, a throw, or a false arm for a
  state the callee's inputs cannot produce, or that one place could
  establish once, puts a guard at every call site, and the guard for
  the impossible case is dead code no reader can tell is dead. Making
  five readers handle a composite key (barwise-931) left the state in
  which carelessness is possible, and two more defects followed
  (barwise-963, -965); `getObjectType` returns `undefined` at about
  130 sites for a state `structural/dangling-role-reference` refuses.
  Explicit declaration is right for what a caller genuinely decides,
  and wrong as a way to avoid solving something once. Authority: root
  `CLAUDE.md`, define errors out of existence;
  `docs/specs/mapper-key-settlement.spec.md`;
  `docs/specs/model-graph-and-id-spaces.spec.md`.
- **The consumer's question has an interface that answers it.** When
  a package reconstructs an answer from a wider one (mapping rule ids
  to constraint kinds, attributing diagnostics, diffing before and
  after), the fix is the operation the question wants, owned by the
  module that has the facts. `@barwise/learn` rebuilt "does this
  constraint reject this population" in three layers over
  `validate(model)`'s flat `Diagnostic[]` before core exposed
  `evaluateConstraintEnforcement`. Authority:
  `docs/specs/constraint-enforcement-predicate.spec.md`.
- **A guard or fallback carries the failure it prevents.** A `??`
  fallback, a defensive `if`, or a magic value with no reason is an
  unknown unknown: the next reader cannot tell whether it is live. The
  `?? roleId` fallbacks in verbalization defend a state validation
  refuses, nothing at the site says so, and the tests came to pin them
  as behaviour. Authority: root `CLAUDE.md`, comments describe what the
  code cannot; `docs/specs/core-branching-load.spec.md`, Principle.
- **A comment near moved or changed code still describes it.**
  `roleGraph.ts`'s header promised a second caller that never
  arrived, and the WS3 spec repeated "two callers" from it instead of
  measuring; PR #448's review found a stale module comment nothing
  else had. A stale comment is trusted where a missing one is not.
  Authority: root `CLAUDE.md`, comments describe what the code cannot.
- **A new name is free.** Grep for it first: `ModelBuilder` names a
  planned WS1 class in one spec and an existing fixture builder
  (`core/tests/helpers/ModelBuilder.ts`, copied into three other
  packages), and a recommendation built on the wrong one had to
  be withdrawn. Authority: `docs/specs/model-graph-and-id-spaces.spec.md`,
  Open decisions, the withdrawal.
- **Together or apart follows lifetime and question, not size.** Code
  answering different questions, or changing for different reasons,
  lives apart even when small; code always read together lives
  together even when large. `DraftModelResult` was refused a field
  with a different lifetime, and four guards sharing one principle
  were refused one gate whose failure output would have had to say
  which of four things went wrong. Authority:
  `docs/specs/pipeline-observability.spec.md`;
  `docs/specs/deterministic-guards.spec.md`.
- **A parameter that exports a decision the callee could make is a
  configuration parameter, and it moves complexity up.** Ask who can
  choose the value better; if the answer is the callee, it decides and
  the parameter goes. Nearest instance, not yet a defect: `lenient`
  travels from `cli/src/workspace/io.ts` and `mcp/src/workspace/resolve.ts`
  through `deserialize` to `addFactType` as `skipPlayerValidation`, so
  three layers carry a choice about reference checking that the loader
  could settle once (14 references; the WS3 spec's third open decision
  asks whether it survives). Authority: Ousterhout ch. 8, pull
  complexity downwards; the first instance here replaces this one.
- **Adjacent layers have different abstractions.** A method whose
  signature is the one it calls, a variable threaded through a layer
  that only forwards it, or a wrapper that adds no vocabulary: each
  layer that does not change the abstraction is a layer the reader
  pays for and learns nothing from. Nearest instance: the same
  `lenient` passes through `loadModel` and `deserialize` untouched
  before anything reads it. Authority: Ousterhout ch. 7, different
  layer, different abstraction.
- **A general mechanism is reused, not forked for the special case.**
  A new helper written for its one call site beside a general one it
  could have been, or a general mechanism grown a special-case branch.
  The role-graph walk lives once, in `model/graph.ts`; a second walk
  over roles elsewhere is the defect this item looks for.
  Authority: Ousterhout ch. 6, general-purpose modules are deeper.
- **A class of errors is handled once, at the level that can act, and
  never swallowed.** A `catch` per call site aggregates upward into
  one handler; a `catch` that drops the error or returns a default
  masks it; and a failure that escapes to the top with no context is
  the same defect from the other side. Instance: a dangling
  constraint-to-role reference reaches `barwise verbalize` as "Cannot
  read properties of undefined (reading 'playerId')", exit 1 (PR
  #475's review), a `TypeError` from `phase1.ts` with no layer between
  it and the operator saying what was wrong. Authority: Ousterhout
  ch. 10, exception aggregation and masking; root `CLAUDE.md`, define
  errors out of existence, for the case where the error should not
  exist at all.
- **Knowledge is not split by when it runs.** Temporal decomposition
  puts one fact into every stage that touches it, so a change to the
  fact edits every stage and misses one silently. A new model field
  needs the class, the config, the serializer twice, the schema, the
  diff, the merge and the split, and two of those failed silently
  (barwise-927: a merge that drops six fields). Authority:
  `docs/specs/core-branching-load.spec.md`, Principle; Ousterhout
  ch. 5, information hiding.
- **A shared function makes two sides agree only when they give it the
  same inputs.** Sharing the rule is half of the guarantee; the other
  half is that each caller derives the inputs the same way. The Ossie
  export and import shared `namespaceOfIris`, and the body said they
  "cannot disagree", but the export passed each concept's local name
  where the import passed the id its suffix rule gives, so two names
  with one local name made them disagree in either direction (PR #909,
  found by its pr-review). Check how each caller computes what it
  passes, not only that the callee is shared. Authority: root
  `CLAUDE.md`, a copy that must agree is shared or derived.
- Two modules that both know one format or convention is the first
  item of the copy group below; run it there.

## When a copy was added or a copy was edited

- A must-agree pair carries a mechanical check in the same commit: a
  shared owner, a derivation, a `parity.manifest.json` entry, or a
  drift test. A "must match" comment is not a check. Authority:
  `duplication-audit` skill; `docs/specs/duplication-drift-guards.spec.md`.
- When one copy was edited, its siblings were grepped for and edited.
- A baseline row added to `audit-baseline.json`,
  `rubric-baseline.json`, or `spec-status-baseline.json` carries a
  note a later reader can act on, and no row was added to make a
  ratchet pass.

## When generated output changed

- The regenerator produced it (`regen:*` scripts, `UPDATE_GOLDEN=1`),
  not a hand edit, and a drift test exists for it. Authority:
  `steward` skill, section 2.

## When tests changed

- No `.skip`, no lowered coverage threshold, no assertion loosened to
  existence, no golden regenerated without a reason in the commit.
- **A new test was seen failing on the defect it guards**, run through
  `barwise/scripts/mutate.mjs` rather than by hand. Coverage does not
  substitute: a guard on a hot path reads as 100% covered and can still
  be indistinguishable from a no-op, which is how a `seen` cycle guard
  shipped with all 30 tests in its file green (barwise-906, sixth
  occurrence). Nor does a hand-rolled `sed`: an anchor a formatter has
  reflowed matches nothing and prints a green run that reads exactly
  like a test which missed the defect. Authority: `session-review`
  skill; `barwise/docs/specs/mutation-verification-helper.spec.md`.
- **A bulk edit of fixtures re-reads each fixture for what it now
  claims.** A `sed` across fixtures changes what each one asserts, and
  a fixture that now claims something false can keep passing by
  accident. Moving every lineage fixture to manifest version 2 left two
  describing a 3.x model with 3.x ids under a version 2 manifest; they passed
  only because impact pooled ids across generations, the defect a later
  review found (PR #902's session review). Authority: root `REVIEW.md`,
  failure mode 3; `assertion-audit` skill, Pass 2.
- **A fixture, `ModelBuilder`, or `fc.Arbitrary` hand-avoids a state
  construction should refuse, rather than constructing it and
  asserting refusal.** `tests/arbitraries/model.ts` derives ids and
  identification-edge direction from position specifically because
  `OrmModel.add*` will not itself refuse a dangling reference or a
  cycle -- the workaround is a marker that the invariant lives one
  layer too late, not evidence of careful test authoring. Name what
  would remove it (usually: the constructor gains the check) rather
  than polishing the workaround. Same item as "a failure the callee
  can rule out is not exported to its callers" above, seen from the
  test side. Authority: root `CLAUDE.md`, define errors out of
  existence.

## When a check, gate, hook, or script was added or changed

- It was watched going red on a planted defect placed where the gate
  looks (tracked or staged, not merely on disk) -- via
  `barwise/scripts/mutate.mjs`, which refuses rather than reporting a
  green it cannot stand behind -- and `scripts/tests/*.test.mjs` pins
  that for a root gate. Authority: `session-review` skill; `npm run
  test:scripts`.
- It resolves paths from the repo root, not the cwd (barwise-918), and
  a new npm script has its root forwarder (`check:root-scripts`).

## When a spec was added or revised

- Requirements are in EARS form; open decisions are genuinely open
  with a recommended default; every mechanism a requirement names
  exists or is delivered by a named workstream; the header dates are
  current. Authority: `spec-writer` skill, the design gate.
- The spec's anchors, the three or four facts the design rests on,
  are re-verified against the code by the reviewer, load-bearing
  first: a spec breaks when an anchor is invalidated, and its author
  is the person least placed to see it. PR #475's spec rested on "the
  surfaces validate before verbalizing", "two callers" and "13
  prologues", none verified, and all three fell on re-measurement.
  Authority: `spec-writer/sensemaking.md`, Anchors and Expectancies.
- Alternatives considered are live competing frames, not strawmen:
  each could have been built, and the reason it lost is grounded
  against the code rather than narrated. A section written to be
  rejected is the dismissible-tension bucket the same file warns is
  where fixation hides. Authority: `spec-writer/sensemaking.md`, Hold
  two or three frames; root `CLAUDE.md`, design it twice.
- Claims drafted ahead of their grounding are marked provisional, and
  tripwires name the signal that reopens the design. A confident
  forward section becomes an anchor for the next revision: the parent
  spec's `joinSegments` helper was invented in a sketch, never built,
  and carried as fact until re-measured. Authority:
  `spec-writer/sensemaking.md`, Forward sections and Tripwires.

## When an ADR changed

- The PR body says what the decision was, what it is now, and why: an
  ADR is edited in place, so the PR is the only record of the change,
  and `git log -p` on the file leads a later reader there. Authority:
  `docs/specs/architecture-index.spec.md`, "History lives in git and
  the PR".
- No spec restates the decision; a spec that settled it points to the
  ADR from its resolved heading. Two statements of one rule drift.
  Authority: the same spec, "An ADR and its spec divide the work".
- `Date:` moved if the decision changed. A script cannot tell a changed
  decision from a reflow, so this is the reviewer's call. Authority:
  the same spec, "The format".
- Each `npm` entry the PR adds or changes in an `Enforced-by:` header
  has a row in `barwise/docs/adr/probes.json` that `npm run adr-probes -- --only <adr>#<id>` reads as CAUGHT (or an `unprobed` row whose
  reason holds), and each `tests` entry a plant line in the body, both
  in the form `spec-writer/adr-writing.md` gives under "The record": the
  enforcer was seen red on a violation of that decision. A gate picked because its name sounds related reads
  green on the violation it was declared for; four batches of
  executable-adrs WS3 shipped such proxies. Entries the PR leaves alone
  need none. Authority: `docs/specs/enforceable-adr-practice.spec.md`,
  WS4 and WS5; the method is `spec-writer/adr-writing.md`.

## When Python was touched

- Every execution is `uv run --frozen [--only-group <g>]` from a cwd
  under `barwise/`; no bare `python3`, `pip`, `--with`, `--isolated`,
  or PEP 723 metadata. An optional tier is a dependency group in
  `barwise/pyproject.toml`, and a one-off is a script in the repo run
  `--frozen`, not one kept elsewhere or given its own requirements. A
  second manifest is refused by `check:python-uv`; a version pinned by
  another route (a script that reads its own requirements) is not.
  Authority: root `CLAUDE.md` conventions.

## When a skill, agent brief, CLAUDE.md, AGENTS.md, or prompt artifact changed

- Reviewed as logic, not documentation: each rule carries its reason;
  nothing restates what another file owns (point instead); it would
  have fired on the case that prompted it; a prompt artifact change
  went through `barwise prompt eval` rather than straight to
  production. Authority: `docs/specs/skills-restructure.spec.md`;
  root `CLAUDE.md` on `--artifacts`.

## When a dependency was added

- Node core or the language does not already provide it, and the
  lockfile was written by the package manager. Authority: root
  `CLAUDE.md` conventions.
