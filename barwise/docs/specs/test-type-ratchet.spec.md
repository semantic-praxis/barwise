# Test files are type-checked in CI, against a baseline that only goes down

Status: Implemented -- WS1
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-944
Plan-reviewed: c63316ad (code-review, pr-review)
Touches: +barwise/packages/core/tsconfig.tests.json,
+barwise/packages/diagram/tsconfig.tests.json,
+barwise/packages/diagram-ui/tsconfig.tests.json,
+barwise/packages/llm/tsconfig.tests.json,
+barwise/packages/code-analysis/tsconfig.tests.json,
+barwise/packages/formats/tsconfig.tests.json,
+barwise/packages/dbt/tsconfig.tests.json,
+barwise/packages/learn/tsconfig.tests.json,
+barwise/packages/promptlab/tsconfig.tests.json,
+barwise/packages/cli/tsconfig.tests.json,
+barwise/packages/mcp/tsconfig.tests.json,
+barwise/scripts/check-test-types.mjs,
+barwise/scripts/tests/check-test-types.test.mjs,
+barwise/test-types-baseline.json,
barwise/scripts/tests/gates-contract.test.mjs,
barwise/scripts/tests/expected-counts.json,
barwise/scripts/lib/ci-gates.mjs,
barwise/package.json,
package.json,
.github/workflows/ci.yml,
CLAUDE.md

In one sentence: a new gate type-checks every package's tests with tsc
and fails on any error not recorded in a baseline, and on a recorded one
that is gone, so today's errors stay listed and the count only goes down.

## Principle

**A gate that cannot see its input must not print PASS**, applied to
the type-checker. Every package but `vscode` excludes `tests/**/*.ts`
from its tsconfig, `npm run lint` is not type-aware, and vitest
transpiles without checking, so a type annotation in a test is
decoration. barwise-944 records six instances: a test asserting a shape
the source no longer has (PR #448), an arity change found by six rounds
of runtime failures instead of one tsc pass, wrong-case `RingType`
literals that ran green, an import of a type the module does not export.
A type-level guard written in a test is silently vacuous.

**Findings close by mechanism.** The owner chose the remedy on
2026-11-29: a ratchet. A type-check of each package's tests runs in CI
against a recorded baseline of today's errors; a new error fails, and
the existing ones are listed and may only go down. This spec is that
ratchet.

## Scope

In scope:

- When a package's tests or source produce a tsc error, under that
  package's `tsconfig.tests.json`, that the baseline does not record, or
  more errors of one recorded row than the baseline counts, the gate
  shall exit 1 and name each error's file, line, code and message.
- When the baseline records a row the run no longer produces, or a
  count above what the run produces, the gate shall exit 1, name the
  rows, and say to lower the baseline with `--write`.
- When tsc cannot be started, is ended by a signal, prints an
  unindented line that is neither a diagnostic nor blank (an indented
  line continues the diagnostic above it), reports an error with no
  file, or exits non-zero with no diagnostic; or when git lists no
  tracked test file; or when the baseline has no `errors` object, or a
  row with an empty `note` or a `count` that is not a positive whole
  number; or when a package with tracked files under `tests/` has no
  `tsconfig.tests.json` and is not `vscode`, or the packages'
  `tsconfig.tests.json` files differ; or when any workspace package but
  `vscode` has no `dist` yet; the gate shall exit 2 and say which.
- When run with `--write` and a baseline exists, the gate shall lower
  counts and remove rows the run no longer produces, through
  `lib/baseline-merge.mjs`, keeping each surviving row's `note`, and
  shall refuse (exit 2, nothing written) when the run has a row or a
  count above the baseline. With no baseline file, `--write` records
  every row with the note `recorded at the ratchet's start
  (barwise-944)`; that is the only write that raises. A raise after it
  is a hand edit of the JSON with a note saying why, which the diff
  shows and the owner reviews, so the command that lowers cannot also
  raise.
- When run with `--write`, the gate shall also refuse while a file under
  a checked package's `src/` or `tests/` is untracked (tsc reads the
  disk and not the index, so its errors would be counted here and
  missing in CI), or while a package's `dist` is older than the newest
  file in its `src/`, since counts measured against a stale build are
  not the ones CI will see. The default check names untracked inputs as
  counted here and not in CI, and goes on.
- CI runs the gate after `build` (tsc reads the dependencies' `dist`),
  skipped on a docs-only change like the other build-reading steps;
  `ci:local` and the fault matrix pick it up from `ci.yml`.

Out of scope:

- Fixing the errors. Workstream 2 works them down, TS2339 first, as the
  owner directed.
- `vitest.config.ts` and `barwise/vitest.shared.ts`, which barwise-944's
  third instance adds. Including them fails every package today on
  module settings (`import.meta` in a file tsc reads as CommonJS), a
  different problem from the tests'. Workstream 3.
- `vscode`, whose own `tsconfig.json` already includes `tests/**` and
  whose `check` step runs in CI (`vscode-typecheck-in-ci.spec.md`).

## Inventory

Measured at origin/main 3412b424 with each package's
`tsconfig.tests.json` as Target architecture gives it, after
`npm run build`:

| Package       | Test files | Errors | Files with errors | tsc seconds |
| ------------- | ---------- | ------ | ----------------- | ----------- |
| core          | 219        | 215    | 48                | 10          |
| formats       | 73         | 324    | 20                | 10          |
| diagram       | 16         | 88     | 9                 | 7           |
| cli           | 60         | 33     | 12                | 5           |
| code-analysis | 15         | 33     | 7                 | 3           |
| dbt           | 20         | 31     | 7                 | 4           |
| llm           | 40         | 27     | 9                 | 6           |
| diagram-ui    | 4          | 15     | 6                 | 8           |
| promptlab     | 22         | 10     | 3                 | 4           |
| mcp           | 39         | 7      | 4                 | 5           |
| learn         | 16         | 3      | 3                 | 3           |

About 790 errors and 65 seconds in all. None is in `src/`, which the
build already checks. Core's 215 match the owner's 214 at 46ce94ed to
within one, which says the method reproduces theirs. Two kinds
dominate: formats' 249 TS2322 (a plain string where the branded
`NormaId` is required) and core's TS2339 (a property read on a type
that does not declare it, often a union read without narrowing).

Not a type error in the usual sense, but counted: diagram, learn and
others import `core/tests/helpers/ModelBuilder.ts`, which imports
core's source, while the package itself imports `@barwise/core` from
`dist`. tsc then holds two copies of core's classes and rejects one
where the other is expected (diagram's 56 TS2345). An error in that
helper is also reported once per package that imports it. The baseline
records these as they are; a shared test-helper package is a separate
design question, filed at the spec commit.

## Target architecture

```
packages/<pkg>/tsconfig.tests.json       (11 packages; vscode excluded)
  extends ./tsconfig.json
  noEmit, incremental false
  rootDir ../..        (tests import across packages; TS6059 otherwise)
  include src/**, tests/** (.ts and .tsx)
  exclude dist, tests/types/** (core's .test-d.ts files have vitest's
          typecheck mode; wiring.test.ts there imports vitest.config,
          which belongs to workstream 3)

scripts/check-test-types.mjs
  root, files = lib/tracked.mjs (REPO_ROOT, trackedFiles), so a broken
              or empty git refuses the way the other gates do
  packages  = dirs under barwise/packages with tracked files in tests/,
              minus vscode (named, with the reason)
  per package, in parallel (a pool of os.availableParallelism()):
              node <REPO_ROOT>/barwise/node_modules/typescript/bin/tsc
              -p tsconfig.tests.json --pretty false, cwd the package dir
  parse     a diagnostic line starts a record; an indented line extends
              the one above it (tsc's elaboration, not a refusal); the
              first line is the message shown; paths normalised to
              barwise/-relative whatever cwd tsc printed them against
  row id    = <pkg>::<file>::TS<code>; no line number and no message, so
              an edit above an error does not move its row and a
              TypeScript upgrade that rewords a message does not either
  row       = { package, file, code, count, note }
  output    a failing row is printed with the run's messages for it, read
              from the run, never stored
  compare   new or higher -> 1; gone or lower -> 1 (stale); cannot read
              -> 2; a row with an empty note -> 2
  --write   first write records all rows; after that it only lowers
              counts and drops gone rows, notes kept, and refuses (2) a
              raise, untracked input under src/ or tests/, or a dist
              older than its src

barwise/test-types-baseline.json   { "$comment", "errors": { <id>: row } }
ci.yml      run: npm run check:test-types   after build, docs_only skip
```

## Alternatives considered

- **Fix every error, then gate on zero.** About 790 edits across 120
  files in one change, with the gate absent until the last one lands.
  The owner chose the ratchet instead.
- **Add `tests/**` to each package's own tsconfig.** The build would
  emit the tests into `dist` and every existing error would break the
  build. A separate no-emit config keeps the build as it is.
- **Type-aware lint (typescript-eslint's project service).** It runs
  the same checker more slowly and through a second configuration, and
  its rules are lint rules, not the compiler's errors.
- **Vitest's typecheck mode.** It runs `*.test-d.ts` assertions, which
  core already uses for its type tests; it does not check ordinary test
  files' bodies.
- **Key a row by file, code and a hash of the message.** It narrows the
  case where a fixed error and a new one of the same code in one file
  cancel out, but a message names types and properties, so a rename in
  source rewords it and moves the row, and a TypeScript upgrade moves
  hundreds at once; each move reads as one stale row and one new one,
  which the `--write` rule above would then refuse as a raise. Keying by
  file and code with a count keeps the ids stable, and the cancelling
  case is named under Risks.
- **Key by line number.** Exact, and moved by every edit above an error.
- **A raise flag on `--write` that takes a reason.** Considered in the
  plan's first revision and dropped in its review: any change could then
  raise the baseline with one typed word, which is the ratchet the owner
  asked for with a door in it. A hand edit is rarer and shows in the
  diff just the same.
- **A baseline file per package.** Eleven files to keep in step; one
  file matches the other ratchets (`audit-baseline.json`,
  `correction-baseline.json`).

## Workstreams (each independently shippable)

### 1. The ratchet

The eleven `tsconfig.tests.json` files, the script, the baseline
written by `--write` and read back by the default check, the
`check:test-types` script in `barwise/package.json` and its root
forwarder (`regen-root-package.mjs`), the CI step, and
`check-test-types.mjs` in `gates-contract.test.mjs`'s list of gates
that refuse when git answers emptily or fails.

Tests in `scripts/tests/check-test-types.test.mjs`, with their count
recorded in `scripts/tests/expected-counts.json`: the diagnostic parser
on tsc's real output shapes (a file diagnostic, a global error, a
continuation line, an unindented stray line, a path printed relative to
a package directory); the comparison (new, higher, stale, lower, equal,
empty note); `--write` on no baseline, lowering, and refusing a raise;
a tsc ended by a signal refusing; and one run of the script's
per-package step over a temporary package with a planted
`const n: number = "x"`, which must produce that row.

The planted-error probe barwise-944 asks for runs once by hand through
`scripts/mutate.mjs --expect-exit 1`, which plants a type error in a
real test file, runs the gate, and counts the mutant caught only on
exit 1, so a refusal cannot pass for a catch. The command and mutate's
verdict go in Implementation notes; the temporary-package test above is
the part that keeps running.

Root `CLAUDE.md` gains one line under Monorepo Commands: tests are
type-checked by `check:test-types` against `test-types-baseline.json`,
and a change that fixes errors lowers it with `--write`.

### 2. Work the TS2339 rows down (provisional: not yet grounded)

One pull request per package or per cause, each lowering the baseline:
TS2339 first, since a test reading a property that does not exist can
pass while checking nothing; then the rest. Not planned file by file
here.

### 3. Config files (provisional: not yet grounded)

`vitest.config.ts` and `vitest.shared.ts` under a config that reads
them as ES modules, as barwise-944's third instance asks.

## API and migration impact

- No package's public API or build changes; the new configs emit
  nothing.
- A change that adds a test type error now fails CI. A change that
  fixes one fails until `--write` lowers the baseline in the same
  change, which is the point of the stale check.
- A TypeScript upgrade can reword messages without moving any row,
  since the key has no message. One that drops errors lowers counts
  through `--write`; one that adds errors fails until they are fixed or
  the baseline is raised by hand with a reason.

## Open decisions (for review)

- **Row key.** Recommended: package, file and code, with a count, as
  weighed in Alternatives.
- **The fault matrix.** Recommended: the gate is not exempted. Its
  three git axes refuse before tsc starts, so they are cheap; the
  unperturbed run, the shallow axis and the three working directories
  each run tsc in full, five runs in all. At 65 seconds sequential that
  would put the matrix past the three minutes
  `docs/adr/gate-refusal-contract.md` states, so the packages run in
  parallel. If the measured parallel run still takes the matrix past
  that bound, the gate takes a `MATRIX_EXCEPTIONS` entry (`scripts/lib/ci-gates.mjs`, listed in Touches for that case) with the
  measured reason in this change, and the exception is the recorded
  decision; the ADR's bound is not edited to fit.
- **Cross-package test helpers.** Recommended: the errors they cause
  are recorded as they are, and the helper question is filed separately
  rather than solved here.

## Risks and testing

- CI time: about 65 seconds sequentially, measured above, less in
  parallel, plus five runs in the matrix. Measured and recorded in
  Implementation notes.
- The row key's blind spot: an error fixed and another of the same code
  added in the same file, in one change, leaves the count equal and
  passes, and nothing in the diff shows it. Accepted for ids that
  survive renames and upgrades; workstream 2 shrinks it, since each
  row it clears to zero closes the blind spot for that file and code.
- A hand raise is not checked for its reason. Every row carries a note,
  so raising an existing row's count and leaving the start note in
  place passes the gate; only an empty note is refused. The diff of
  `test-types-baseline.json` is where a reviewer sees it.
- The stale-dist refusal reads mtimes. A checkout or stash that moves
  `src/`'s timestamps without changing it leaves a build that does not
  rewrite `dist`, and the refusal stands until that package's `dist`
  is deleted and rebuilt, which its message says.
- Shared helpers: an error in `core/tests/helpers/ModelBuilder.ts` is
  reported under each package that imports it, as a row of that
  package, since the row key includes the package.
- tsc reads dependencies from `dist`, so the step must follow `build`;
  run before it, every cross-package import would fail. The script
  refuses (exit 2) when a package's `dist` is missing rather than
  report those errors as new.
- The gate's own correctness: the planted-error probe on a real file,
  the unit tests above, `gates-contract.test.mjs`'s git faults, and the
  fault matrix.

## Non-goals

- No test is changed to make it type-check in workstream 1.
- No change to lint, vitest or the build.

## Implementation notes

Workstream 1, 2026-12-11.

- The first `--write` recorded 155 rows and 775 errors, not the
  Inventory's 790: the Inventory was measured with `vitest.config.ts` in
  each config, which this plan leaves out, and each package lost its one
  TS2769 from it (formats 323, core 214, diagram 87, cli 32,
  code-analysis 32, dbt 30, llm 26, diagram-ui 14, promptlab 9, mcp 6,
  learn 2). Core's 214 now matches the owner's count at 46ce94ed exactly.
- The gate takes 19 seconds with the packages in parallel on four cores.
  Under `fault-matrix --only check-test-types` it took 99 seconds over
  five readings (git-empty and git-absent refused, git-shallow
  INDEPENDENT, cwd INVARIANT, writes CLEAN, 0 findings). The whole matrix
  took 155 seconds without it on the last full run, so with it the
  matrix would pass the three minutes the ADR states. Per the Open
  decision, the gate takes a `MATRIX_EXCEPTIONS` entry with that reason;
  its git faults stay pinned in `gates-contract.test.mjs`, and `--all`
  still runs it.
- The probe, through mutate rather than by hand:
  `node scripts/mutate.mjs --file barwise/packages/learn/tests/attributableRejection.test.ts`
  with a planted `const planted: number = "x";` and `--expect-exit 1`
  reported CAUGHT, and the gate named the new TS2322 row.
- Mutations of the script against `check-test-types.test.mjs`: the
  raise and lower comparisons at their boundaries, the raise refusal in
  `--write`, the signal refusal, the stale-dist check, the untracked
  refusal, the continuation rule, the empty-note refusal and the
  exit-with-nothing refusal were each caught. The lower boundary came
  back uncaught at first, because no case lowered a row by exactly one;
  the comparison test now does. Uncaught and kept: the spawn-error branch
  (tsc runs under `process.execPath`, which cannot be absent while the
  gate is running), and a comment-only control.
- After code review: a baseline row whose `count` is missing or not a
  whole number compared false both ways and let any number of errors
  through, so it is now refused with an empty note; a file with no
  `errors` object is refused rather than read as empty; the eleven
  configs are held equal by the gate itself, since they are one
  decision; tsc's two streams are read apart and decoded as text; and
  untracked files are named as counted here and not in CI, since tsc
  reads them, which is the opposite of what `tracked.mjs`'s notices
  say for the other gates. The hand-raise and stale-dist limits went
  under Risks.
