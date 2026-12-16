# Every refusal in the gate scripts is mutation-tested, not only the ones someone picks

Status: Implemented -- WS1
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-1049
Plan-reviewed: f72b78d7 (code-review, pr-review)
Touches: barwise/scripts/mutate.mjs,
barwise/scripts/tests/gates-contract.test.mjs,
barwise/scripts/tests/expected-counts.json,
+barwise/scripts/audit-refusals.mjs,
+barwise/scripts/tests/audit-refusals.test.mjs,
+barwise/refusal-mutants-baseline.json,
barwise/package.json,
package.json,
barwise/scripts/lib/ci-gates.mjs,
barwise/scripts/lib/changed-class.mjs,
.github/workflows/ci.yml

In one sentence: a sweep finds every refusal site in `barwise/scripts`
by pattern, neutralizes each one through `mutate.mjs` with an
occurrence index so no site is out of reach, runs the tests that can
reach it, and records the survivors in a baseline that fails on a new
survivor and on a stale one.

## Principle

**The shadow and the property.** Line coverage calls every refusal in
the gate scripts covered, and on 2026-09-23 a pilot showed eight of
twenty-four sites in two files surviving their neutralization: the code
ran, nothing asserted that it refused for the right reason. Coverage is
the shadow; whether a test fails when the refusal is gone is the
property, and only mutation measures it (barwise-1049).

**A finding is closed by a mechanism.** Hand-picked mutations share the
blind spot of hand-picked tests: the author mutates what they meant to
cover. An enumerator picks the sites instead, and a baseline that must
shrink is the record of what is still open.

**Define errors out of existence.** The pilot could not mutate eight
sites, because `mutate.mjs` anchors on text that must be unique and
every multi-line `refuse(` call opens with the same line. Rather than
making each caller find a unique anchor, `mutate.mjs` learns to target
the Nth occurrence, once.

## Scope

- **Sites.** The sweep shall treat as a site, in `barwise/scripts/*.mjs`
  and `barwise/scripts/lib/*.mjs`, every `throw new Error(`; every call
  `refuse(` that is not its definition (`function refuse(`) and not a
  method (`x.refuse(`); every `process.exit(2)`; and every
  `process.exit(NAME)` where the same file declares `const NAME = 2`
  (`REFUSED`, `EXIT_MALFORMED`), which takes in `mutate.mjs`'s own
  restore and baseline refusals. Text inside comments is not a site.
  Tests, hooks and `optimizer/` are out of scope. The literal forms
  counted 362 sites in 66 files on 2026-12-11; WS2 states the final
  count.
- **Anchor.** The sweep shall anchor each site on its whole line,
  newline before and after (`"\n" + line + "\n"`), so an indented line
  never matches inside a more deeply indented one, and shall compute
  `--count` and `--occurrence` by the same substring count `mutate.mjs`
  uses on that anchor. That count skips overlapping matches, so two
  adjacent identical lines count once, and a line with no newline on one
  side (a file's first or last) matches nothing. So when the anchor's
  count differs from the number of lines equal to the site's line, the
  sweep shall report the site NOT MEASURABLE, naming the reason, rather
  than mutate a neighbour. Otherwise the site and the occurrence
  `mutate.mjs` changes are the same text, and a test pins it, with one
  fixture for each mismatch case.
- **Neutralization.** Within the anchor, `throw new Error(` becomes
  `void new Error(`, and `refuse(` and `process.exit(` become
  `[].push(`. Each keeps the call's arguments, so a multi-line call
  with a trailing comma still parses, and each does nothing. (`void (a,
  b,)`, the pilot's form, does not parse.)
- **Which tests run.** A test file can reach a site when it names the
  site's file (its basename without `.mjs`) or names a script that
  imports that file, directly or through other imports. Derived from the
  source each run, never listed by hand. When no test file can reach a
  site, the sweep shall report it as a survivor with the reason "no test
  names it". The files run one at a time through `scriptTestEnv`, those
  that name the site's own file first, each with a per-test timeout, and
  the run stops at the first failing file.
- **Readings.** Per site, `mutate.mjs`'s own three: CAUGHT (exit 0),
  SURVIVED (exit 1), NOT MEASURABLE (exit 2, with its message). A test
  that times out has failed, so a mutant that makes a script hang reads
  CAUGHT; the hang is a change the suite saw.
- When `mutate.mjs` refuses a site, the sweep shall report it NOT
  MEASURABLE with the refusal's text, and exit 2 at the end, since the
  run did not answer for every site. Exit 2 takes precedence over a
  finding (`docs/adr/gate-refusal-contract.md`).
- After each site, the sweep shall check that `git status --porcelain`
  is what it was before the site, and stop with exit 2 if not: a
  neutralized refusal can let a script write files `mutate.mjs` does
  not watch.

## Target architecture

### `mutate.mjs --occurrence N`

`--occurrence N` replaces only the Nth occurrence (counting from 1) of
`--old`. `--count` still asserts the total: with `--occurrence`, the
anchor must occur exactly `--count` times (default 1, as now) and `N`
must be at most `--count`. So a caller that read the file, counted 7
identical anchors and asked for the 5th is refused if the file now holds
6 or 8, the guard the anchor count already gives. Everything else -- the
baseline run, the backup, the SHA-256 restore, the exit codes -- is
unchanged.

### `scripts/audit-refusals.mjs`

`npm run audit:refusals`, a ratchet beside `audit:duplication`,
`audit:rubric`, `audit:specs` and `audit:corrections`:

- `--check` (default): sweep the sites in scope and compare the
  survivors with `refusal-mutants-baseline.json`. Exit 1 on a survivor
  not in the baseline, or on a baseline row whose site was measured and
  is now caught or gone. A row whose site was NOT MEASURABLE this run is
  neither, and the run exits 2.
- `--write`: record the survivors through `lib/baseline-merge.mjs`, so
  a row's `verdict` and `note` (equivalent mutant; accepted, with
  reason; fix pending) survive a rerun. When any site was NOT
  MEASURABLE, `--write` shall refuse, as `run-script-tests.mjs --write`
  refuses an unclean run, since a missing reading would drop a judged
  row.
- `--files <paths...>` or `--changed <ref>`: limit the sweep, and the
  stale-row half of the check, to those files. A scoped `--write`
  carries every row outside the scope through unchanged before the
  merge, because `mergeBaselineRows` writes only the ids it is given.
  `--changed` also takes in changed test files: each one's sites are
  the sites it can reach, by the same mapping read backwards, so a
  loosened assertion is swept too.

A row's id is a digest of the file, the site's whole call text through
its closing parenthesis with whitespace collapsed, and its ordinal among
calls in that file whose text is identical. Adding a different call
above a site does not change its id.

## Alternatives considered

1. **A curated manifest of mutations** (`mutation-verification-helper`
   WS3, provisional). Rejected for the reason the issue gives: someone
   picks the entries, and the pilot's survivors were in code whose
   author had picked mutations.
2. **AST-located mutation.** Exact, but a second instrument beside the
   one barwise-906 hardened; the occurrence index reaches every site the
   enumerator finds with the instrument already trusted.
3. **Run the whole script suite per site.** About 150 seconds a site in
   parallel, many hours for a sweep. The import-derived mapping narrows
   it; see Risks for what it still costs.
4. **A baseline run once per file, outside `mutate.mjs`.** Halves the
   cost, but only by letting a caller vouch for a baseline the
   instrument did not take, the bypass barwise-1019 closed. Not taken.

## Workstreams (each independently shippable)

### 1. `mutate.mjs --occurrence`

The flag, its tests in `gates-contract.test.mjs` (the Nth occurrence
changes and no other; `N` above `--count`, below 1 or not a whole number
is refused; a total other than `--count` is refused with `--occurrence`
as without it; `--occurrence` with the default `--count` of 1 behaves as
today), and the usage text. Meets the acceptance criterion that
occurrence-indexed anchoring reaches every multi-line `refuse(` in
`pr-risk.mjs`, shown by running it against the git-diff refusal.

### 2. The sweep and its baseline

`scripts/audit-refusals.mjs`, its tests, the first full sweep and the
baseline it writes, the npm script and its root forwarder. The pull
request states the measured time of the full sweep and of the most
expensive file.

### 3. CI

A diff-scoped run (`--changed origin/main`) on pull requests that change
a script with sites or a script test, through a class in
`changed-class.mjs`. The step is listed in `MATRIX_EXCEPTIONS`, with the
reason that it writes the tracked scripts it measures by design, so the
fault matrix does not run it under every axis; its own refusals are
covered by its tests.

## Open decisions (for review)

1. **Is the diff-scoped run in CI required or advisory?** The issue
   names this as the one real decision. Recommend required, deciding on
   WS2's measured times rather than an estimate. Taken as required until
   the owner says otherwise.

## Risks and testing

- **Cost.** `mutate.mjs` runs its command twice per site, unmutated and
  mutated (barwise-1019), and the unmutated run passes, so it runs every
  reachable test file. A caught site then costs that plus the files up
  to the one that catches it; a survivor costs twice. Libraries most
  scripts import (`lib/tracked.mjs`, `lib/args.mjs`) reach most test
  files, so their sites dominate. A full sweep is hours and on demand;
  CI sweeps changed files.
- **Mapping misses.** A test that reaches a file only through
  `npm run <script>` and never names it is not found, so its sites read
  as "no test names it". That errs toward a reported survivor, which a
  reviewer can judge, and not toward a false catch.
- **Timing-sensitive tests** under a sweep's load can fail unmutated;
  `mutate.mjs` then refuses the site, which reads NOT MEASURABLE rather
  than CAUGHT.
- **Positive controls.** WS1: each new test seen failing against the
  unchanged `mutate.mjs`. WS2: a planted weak test (a refusal test with
  its message assertion removed) makes `--check` report that site as a
  new survivor, with the exit status read directly; and the git-diff
  refusal in `pr-risk.mjs` appears as a measured site.

## Non-goals

- Mutating anything but refusal sites (the Stryker ratchet,
  `mutation-ratchet.spec.md`, covers package source).
- Fixing the survivors the first sweep finds; each gets a baseline row
  and its own issue.

## Implementation notes

### WS1 (`mutate.mjs --occurrence`)

- The four tests in `gates-contract.test.mjs` were run against the
  unchanged `mutate.mjs` first: three failed (the Nth-occurrence test,
  the index refusals, and the unknown-option refusal), and the fourth,
  `--occurrence 1` on an anchor that occurs once, passed by design as
  the no-regression control.
- Writing the first test found a second hazard the issue did not name:
  `parseArgs` read any `--name value` pair and ignored names it did not
  know, so a misspelled `--occurence 4` ran the whole-file replacement
  and reported on a different mutant than the one asked for. Unknown
  options are now refused, with exit 2.
- Acceptance: `pr-risk.mjs`'s git-diff refusal is the fourth of five
  occurrences of `"\n    refuse(\n"`. Neutralizing only that one
  (`--count 5 --occurrence 4`, to `[].push(`) against
  `gates-review.test.mjs` and `review-workflows.test.mjs` reported
  CAUGHT, by "pr-risk REFUSES a base ref git cannot resolve, from
  inside a repository", in 1 minute 26 seconds.
- Mutation of the new code, against the occurrence tests: the slice
  index off by one, the beyond-`--count` check removed, the lower bound
  relaxed to 0, the unknown-option refusal removed, and the
  `occurrence === null` branch forced, were each CAUGHT. A comment-only
  control was UNCAUGHT, as it should be.
- Code review of the implementation found four more ways for a run to
  report on a site other than the one asked for, all now refused with
  exit 2 and tested: a repeated option (the last value used to win
  silently), an empty `--old` (it splits the file into characters, so
  `--occurrence` would insert rather than replace), a `--count` that is
  not a plain integer (`0x3` and `1e0` were read as numbers while the
  same forms of `--occurrence` were refused), and `--occurrence` above 1
  with no `--count` (refused before, but with a message naming a flag
  the caller never typed). The CAUGHT and UNCAUGHT lines now name the
  occurrence, since the anchor text is the same for every index. The
  five new assertions failed against the first version, and each new
  branch was mutated and CAUGHT. No existing caller is affected:
  `adr-probes.mjs` passes no `--count`, and none of its 54 probes has an
  empty anchor.
