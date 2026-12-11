# Test files are type-checked in CI, against a baseline that only goes down

Status: Draft -- no workstream implemented
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-944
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
- When tsc cannot be started, prints a line that is neither a
  diagnostic nor blank, reports an error with no file, or exits non-zero
  with no diagnostic; or when git lists no tracked test file; or when a
  package with tracked files under `tests/` has no `tsconfig.tests.json`
  and is not `vscode`; or when a workspace package that a checked
  package depends on has no `dist` yet; the gate shall exit 2 and say
  which.
- When run with `--write`, the gate shall rewrite the baseline's counts
  from the run through `lib/baseline-merge.mjs`, keeping each surviving
  row's `note`.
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
  exclude dist, tests/types/** (core's type tests have their own config)

scripts/check-test-types.mjs
  packages  = dirs under barwise/packages with tracked files in tests/,
              minus vscode (named, with the reason)
  per package: node <barwise>/node_modules/typescript/bin/tsc
               -p tsconfig.tests.json --pretty false
  row id    = <pkg>::<file>::TS<code>::<sha256(message) first 12>
              file relative to barwise/, message with the repo path
              removed; no line number, so an edit above an error does
              not move its row
  row       = { package, file, code, message, count, note }
  compare   new or higher -> 1; gone or lower -> 1 (stale); cannot read -> 2
  --write   counts from the run, merged over the existing notes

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
- **Key a row by file and code only, with a count.** Shorter, but a
  fixed error and a new one of the same code in one file cancel out.
  Keying by message as well narrows that to the same message, which is
  rarer and still a fair trade for keys that survive line moves.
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

Tests in `scripts/tests/check-test-types.test.mjs`: the diagnostic
parser on tsc's real output shapes (a file diagnostic, a global
error, a continuation line); the comparison (new, higher, stale, lower,
equal); and one run of the script's per-package step over a temporary
package with a planted `const n: number = "x"`, which must produce that
row. The planted-error probe barwise-944 asks for is also run by hand on
a real test file and recorded in Implementation notes, with the gate's
exit status read directly.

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
- A TypeScript upgrade can reword messages, which moves rows' ids: the
  run reports the old rows stale and the new ones new, in equal number.
  `--write` in the upgrade's own change settles it.

## Open decisions (for review)

- **Row key.** Recommended: file, code and message, with a count, as
  weighed in Alternatives.
- **The fault matrix.** Recommended: the gate is not exempted. The
  matrix runs it once per axis, which adds roughly a minute per run to
  the last CI step; an exemption would leave a new gate outside the
  contract it exists to hold.
- **Cross-package test helpers.** Recommended: the errors they cause
  are recorded as they are, and the helper question is filed separately
  rather than solved here.

## Risks and testing

- CI time: about 65 seconds sequentially, measured above, plus the
  matrix's runs. The packages could run in parallel later if it matters.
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
