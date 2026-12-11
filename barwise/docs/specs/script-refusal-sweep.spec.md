# Every refusal in the gate scripts is mutation-tested, not only the ones someone picks

Status: Draft
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-1049
Touches: barwise/scripts/mutate.mjs,
barwise/scripts/tests/gates-contract.test.mjs,
barwise/scripts/tests/expected-counts.json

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

- **Sites.** In `barwise/scripts/*.mjs` and `barwise/scripts/lib/*.mjs`,
  every `throw new Error(`, every call `refuse(` (not its definition,
  and not a method such as `x.refuse(`), and every `process.exit(2)`.
  Counted on 2026-12-11: 362 sites in 66 files. Tests, hooks and
  `optimizer/` are out of scope.
- **Neutralization.** `throw new Error(` becomes `void new Error(`, and
  `refuse(` and `process.exit(2)`'s `process.exit(` become `[].push(`.
  Each keeps the call's arguments, so a multi-line call with a trailing
  comma still parses, and each does nothing. (`void (a, b,)`, the
  pilot's form, does not parse.)
- **Which tests run.** A test file can reach a site when it names the
  site's file (its basename without `.mjs`) or names a script that
  imports that file, directly or through other imports. Derived from the
  source each run, never listed by hand. A site no test file can reach
  is a survivor with the reason "no test names it".
- **Readings.** Per site, `mutate.mjs`'s own three: CAUGHT (exit 0),
  SURVIVED (exit 1), NOT MEASURABLE (exit 2, with its message). The
  tests run file by file, each through `scriptTestEnv`, and stop at the
  first failing file, so a caught site costs only the files up to the
  one that catches it.
- When `mutate.mjs` refuses a site (the tests already fail unmutated, or
  the restore does not verify), the sweep shall report that site as NOT
  MEASURABLE with the refusal's text, and shall exit 2 at the end, since
  the run did not answer for every site.

## Target architecture

### `mutate.mjs --occurrence N`

`--occurrence N` replaces only the Nth occurrence (counting from 1) of
`--old`. `--count` still asserts the total: with `--occurrence`, the
anchor must occur exactly `--count` times (default 1, as now) and `N`
must be at most `--count`. So a caller that read the file, counted 7
identical `refuse(` lines and asked for the 5th is refused if the file
now holds 6 or 8, which is the guard the anchor count already gives.
Everything else -- the baseline run, the backup, the SHA-256 restore,
the exit codes -- is unchanged.

### `scripts/audit-refusals.mjs`

`npm run audit:refusals`, the third `audit:*` ratchet beside
`audit:duplication` and `audit:rubric`:

- `--check` (default): sweep the sites in scope, compare the survivors
  with `refusal-mutants-baseline.json`, exit 1 on a survivor not in the
  baseline or a baseline row whose site is now caught or gone, exit 2
  when any site was NOT MEASURABLE.
- `--write`: record the survivors through `lib/baseline-merge.mjs`, so
  a row's `verdict` and `note` (equivalent mutant; accepted, with
  reason; fix pending) survive a rerun.
- `--files <paths...>` or `--changed <ref>`: limit the sweep, and the
  stale-row half of the check, to those files.

A row's id is a digest of the file, the site's line with whitespace
collapsed, and its occurrence among identical lines in that file, so
editing an unrelated line does not churn the baseline.

## Alternatives considered

1. **A curated manifest of mutations** (`mutation-verification-helper`
   WS3, provisional). Rejected for the same reason the issue gives:
   someone picks the entries, and the pilot's survivors were in code
   whose author had picked mutations.
2. **AST-located mutation.** Exact, but a second instrument beside the
   one barwise-906 hardened; the occurrence index gets every site the
   enumerator finds with the instrument already trusted.
3. **Run the whole script suite per site.** About 150 seconds a site,
   15 hours for a sweep. The import-derived mapping and the first-fail
   stop bring a caught site to seconds.

## Workstreams (each independently shippable)

### 1. `mutate.mjs --occurrence`

The flag, its tests in `gates-contract.test.mjs` (the Nth occurrence
changes and the others do not; `N` above `--count` is refused; a total
other than `--count` is refused with `--occurrence` as without it), and
the usage text. Meets the acceptance criterion that occurrence-indexed
anchoring reaches every multi-line `refuse(` in `pr-risk.mjs`, shown by
running it against the git-diff refusal.

### 2. The sweep and its baseline

`scripts/audit-refusals.mjs`, its tests, the first full sweep and the
baseline it writes, the npm script and its root forwarder.

### 3. CI

A diff-scoped run (`--changed origin/main`) on pull requests that touch
`barwise/scripts/*.mjs` or `scripts/lib/*.mjs`.

## Open decisions (for review)

1. **Is the diff-scoped run in CI required or advisory?** The issue
   names this as the one real decision: a pull request that touches a
   busy library can spend many minutes. Recommend required, scoped to
   pull requests whose changed files include a script with sites, with
   the measured time of WS2's sweep stated in WS3's pull request so the
   cost is a number when it is decided. Taken as that until the owner
   says otherwise.

## Risks and testing

- **Cost.** `mutate.mjs` runs its command twice per site (the baseline
  run of barwise-1019 is unconditional, and stays so). A full sweep is
  hours; it is on demand, and CI sees only changed files.
- **Mapping misses.** A test that reaches a file only through
  `npm run <script>` and never names it is not found, so its sites read
  as "no test names it". That errs toward reporting a survivor, which a
  reviewer can judge, rather than toward a false catch.
- **Timing-sensitive tests** under a sweep's load could fail unmutated;
  `mutate.mjs` then refuses the site, which reports it NOT MEASURABLE
  rather than CAUGHT.
- WS1 tests: listed under its workstream, each seen failing against the
  unchanged `mutate.mjs` first.

## Non-goals

- Mutating anything but refusal sites (the Stryker ratchet,
  `mutation-ratchet.spec.md`, covers package source).
- Fixing the survivors the first sweep finds; each gets a baseline row
  and its own issue.
