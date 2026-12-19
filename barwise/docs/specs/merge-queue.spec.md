# A merge queue for main that tests the tree main becomes

Status: Draft -- no workstream implemented

Created: 2026-12-16
Last-updated: 2026-12-16
Tracking: barwise-tb6 (found by barwise-hp3)
Touches: .github/workflows/ci.yml, barwise/scripts/lib/ci-gates.mjs,
barwise/scripts/lib/merge-record.mjs, barwise/scripts/check-merge-record.mjs,
barwise/scripts/hooks/merge-guard.mjs, barwise/docs/adr/merge-delegation.md,
.claude/skills/steward/SKILL.md, barwise/scripts/beads-crud.mjs,
barwise/scripts/tests/

## Principle

A green check has to mean that the thing being merged was tested. Today it
means less: CI tests each pull request against the main it last saw, and
main is the combination nobody tested. On 2026-12-16 two pull requests
each added a test to `ci-conditions.test.mjs`, each recorded the count 22
in `expected-counts.json`, git merged the identical lines cleanly, and main
went red with 23 tests against a manifest of 22 (barwise-hp3). Both runs
were honest; neither was about main. This is the shadow-and-property
pattern from the root CLAUDE.md: a PR's green run stands for "main stays
green" only while main does not move under it, and on a day with many
merges main moves every few minutes.

A merge queue closes that gap by testing the merge itself before main
advances. It cannot be switched on as things stand: four parts of the
repository assume merges happen the way they do today, and switching the
queue on before they change would either merge untested code or turn main
red on every merge. This spec changes those four parts so that turning the
queue on is one settings edit the owner makes at the end.

## Should we switch the queue on now and fix things after? (resolved: no)

Each of the four blockers breaks merging on its own:

| Blocker                                                                                                                                                  | What happens if the queue is on today                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml` listens only to `push` and `pull_request`                                                                                                       | The queue's `merge_group` event starts no CI, so a required check never reports and every entry waits until it times out               |
| The `main` ruleset (id 13145376) requires no status check; its only rules are `deletion` and `non_fast_forward`                                          | With nothing required, the queue merges each entry at once, untested, which is today's behavior with extra steps                       |
| `check:merge-record` fails a merge commit that carries no `Reviewed-head`/`Review` pair and no `Owner-directed` trailer (`judgeMerge`, merge-record.mjs) | A queue writes its own merge commit message, so every queued merge lacks the trailers and the push run on main fails                   |
| 25 of the last 60 merges into main changed `.beads/issues.jsonl`, which grows by appending lines                                                         | GitHub runs no custom merge driver, so two queued PRs that each add an issue conflict at the end of the file and the second is ejected |

The first two make the queue useless and the third makes it harmful, so
they are fixed before the switch. The fourth does not break the queue but
would eject about two of every five entries, and a queue that ejects that
often costs more attention than the manual loop it replaces.

## Scope

In scope:

- When a `merge_group` event fires, CI shall run the `ci` job on the merge
  group's head with the full pipeline, so the check the queue waits on
  reports on the tree main is about to become.
- When CI runs on a merge group, `check:merge-record` shall judge only the
  history up to the merge group's base, so the queue's own unrecorded
  merge commits are not judged before they exist on main.
- When a queue merge lands on main, `check:merge-record` shall accept it
  if and only if the pull request carries the record decision 1 or 5 of
  `merge-delegation.md` asks for, read from the pull request's comments
  rather than the merge commit's trailers, and the merged head equals the
  head that record names.
- When two pull requests each add issues to the tracker, the tracker's
  on-disk order shall make their additions land at different places in
  the file, so GitHub's line merge combines them without a conflict in
  the common case.
- When the owner approves, the `main` ruleset shall require the `ci` check
  and route merges through a merge queue.

Out of scope: the Copilot review and Tracker conflicts workflows, which
fail at startup for a separate reason (GitHub's 2026-12-02 block on
`pull_request_target`); release tagging; any change to what a review must
find before a merge.

## Inventory

| Area                                                     | Current state                                                                                                 | Verdict                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `.github/workflows/ci.yml` triggers                      | `push` to main, `pull_request` (opened, synchronize, reopened, edited)                                        | gains `merge_group`                                                           |
| `ci.yml` "Base of the merge under test"                  | `HEAD^1` on `pull_request` only                                                                               | also sets the base from `github.event.merge_group.base_sha`                   |
| `ci.yml` PR-only gates                                   | tracker-closes, plan-review, spec-first, fault-matrix, docs-only detection run on `pull_request` only         | stay PR-only: each judges one PR's own diff, which a merge group does not add |
| `ci.yml` `check:merge-record` step                       | runs on every event; git half from `BASE_SHA` on a PR, from `HEAD` on a push                                  | given the merge group's base on `merge_group`                                 |
| `scripts/lib/ci-gates.mjs`                               | derives ci-local's gate list from `ci.yml` and understands the `pull_request` atom only                       | learns the `merge_group` atom, so ci-local and the architecture judge agree   |
| `scripts/lib/merge-record.mjs`, `check-merge-record.mjs` | git half requires trailers on every merge since `MERGE_RECORD_SINCE`; API half reads verdict comments on push | git half defers a queue merge to the API half; API half reads its record      |
| `scripts/hooks/merge-guard.mjs`                          | refuses a merge call with no head pin, a non-`merge` method, or `--auto`                                      | learns the call that adds a PR to the queue (WS3)                             |
| `docs/adr/merge-delegation.md`                           | decisions 1, 2 and 5 put the record in trailers and pin the REST merge                                        | amended: the record may live in a comment, and the pin is checked after       |
| `.beads/issues.jsonl` writers                            | new issues are appended; the file is not ordered by id                                                        | written in id order (WS4)                                                     |
| `main` ruleset 13145376                                  | `deletion`, `non_fast_forward`                                                                                | gains `required_status_checks` (`ci`) and `merge_queue`, on the owner's word  |

The beads merge driver (`scripts/beads-merge-driver.mjs`) looks affected
and is not: it still resolves local merges, and nothing here changes its
rules. The tracker-conflicts workflow is not touched either.

## Target architecture

```
PR opened/pushed ──> ci (pull_request): full PR gates, as today
        │
        │ owner or agent adds the PR to the queue, pinned to its head
        v
merge group gh-readonly-queue/main/pr-N-<sha>
        │
        └─> ci (merge_group): build, test, lint, scripts on the combined tree;
            check:merge-record judges history up to the group's base only
        │
        v  ci green ──> GitHub fast-forwards main to the group's merge commit
                         (merge method: merge, so the PR head stays a parent)
push to main ──> ci (push): check:merge-record git half sees a queue merge
                 with no trailers and hands it to the API half, which requires
                 a verdict comment (merge) or an Owner-directed comment naming
                 the merged head (the second parent)
```

## Alternatives considered

- **Require branches to be up to date (strict status checks), no queue.**
  Every PR would have to be re-synced with main and re-tested after each
  merge before it could land. That is exactly what was done by hand on
  2026-12-16, one PR at a time, about 10 minutes each: it works and it is
  correct, but each merge invalidates every other PR's run, so it scales
  with the number of open PRs. The queue does the same thing without a
  person re-syncing. It also needs WS1 and WS4 less, which makes it a
  cheaper fallback if the queue turns out not to be reachable from the
  agent's tools (see WS3).
- **Leave merges as they are and catch breaks after.** Main's push run
  already catches a combined-tree break, minutes later. That is today's
  state, and it cost a stopped merge run and a fix PR on 2026-12-16. It is
  the right choice only if merges stay rare.
- **Write the trailers into the PR body and set the repository's merge
  commit message to the PR body.** This would keep the record in the
  commit. It is not chosen because a body can be edited after the review
  it records, and because it is not verified that the queue honors that
  repository setting.

## Workstreams (each independently shippable)

Each workstream is inert until WS5: none changes how merges work while the
queue is off, so each can land and be reverted alone.

### 1. CI runs on merge groups

Add `merge_group: types: [checks_requested]` to `ci.yml`. Set the base
step's output from `github.event.merge_group.base_sha` when the event is
`merge_group`, so `check:merge-record` reads history up to the group's
base. Leave the PR-only gates PR-only, with their comments saying why: they
judge what one PR adds over its base, and a merge group holding several
PRs has no single such diff. Docs-only detection stays PR-only too, so a
merge group always runs the full pipeline, as a push to main does today.
Teach `ci-gates.mjs` the `merge_group` atom, with a test, so ci-local's
gate list keeps matching CI. First because it is a trigger and an `if:`
change with no effect until a queue sends the event.

### 2. The merge record for queue merges (provisional: not yet grounded)

Amend `merge-delegation.md` decisions 1, 2 and 5 so the record of a queue
merge is the pull request comment that decision 1 already requires (the
verdict line naming the head), or an `Owner-directed: <quote>` comment for
decision 5, posted before the PR is added to the queue. Change
`judgeMerge` so a merge with no trailers is not a finding in the git half
when it is a queue merge, and change the API half to require, for each
such merge, a comment whose named head equals the merge's second parent.
What marks a merge as a queue merge has to be grounded before this lands:
candidates are the committer, the subject GitHub writes, and the
`gh-readonly-queue/` ref the push came from, and the gate must not let a
hand merge pass by imitating one.

### 3. How the agent adds a PR to the queue (provisional: not yet grounded)

The agent's sessions reach GitHub through REST only; GraphQL is refused,
and adding a PR to a merge queue is, as far as this spec has found, a
GraphQL mutation (`enqueuePullRequest`, which takes an expected head). The
REST `PUT .../merge` is expected to be refused on a queue-protected
branch. The session environment offers an auto-merge endpoint, which on a
queue branch adds the PR to the queue, but merge-guard refuses auto-merge
today because it does not pin the head. This workstream finds a pinned
path and teaches merge-guard to accept it. If no pinned path exists, it
says so, and Open decision 3 applies.

### 4. Tracker order that GitHub can merge (provisional: not yet grounded)

Write `.beads/issues.jsonl` in id order. Ids carry a random
three-character suffix (`barwise-k3x`) since barwise-w1u, so two PRs that
each add an issue insert lines at unrelated places in the file, and
GitHub's line merge combines them, where today both append after the same
last line and conflict. Edits to an existing issue already change only its
own line. A one-time reordering commit lands first, then `beads-crud.mjs`
writes in order and `check-beads.sh` refuses an unordered file. Before it
lands: confirm that the `bd` binary, where people use it, does not rewrite
the file in another order, and measure how often two random ids land on
adjacent lines in a 950-line file.

### 5. Switch the queue on (owner)

The owner edits the `main` ruleset, or tells the agent to: add
`required_status_checks` with the `ci` check, and a `merge_queue` rule
with merge method `merge` and the group settings Open decision 2 picks.
Nothing loosens: the existing `deletion` and `non_fast_forward` rules
stay.

## API and migration impact

- No package's public API changes. Every change is in CI, scripts, the
  ADR, the steward skill and the tracker's on-disk order.
- CI minutes roughly double per merged PR: one run on the PR, one in the
  queue. The repository is public, so the minutes are free.
- After WS5, a PR merges only through the queue, for people and the agent
  alike; the steward skill's section 4b changes with WS3.

## Open decisions (for review)

- **1. Where the record of a queue merge lives.** A pull request comment
  (recommended: decision 1 already requires one, so it adds no new step,
  and it cannot be edited into agreement after the fact without the edit
  showing), or trailers in the PR body copied into the merge commit by a
  repository setting (keeps the record in git, but the body is editable
  and the queue's use of that setting is unverified).
- **2. Group size.** One PR per group (each merge tested alone, about six
  merges an hour at today's 10-minute CI), or up to five (several merges
  per run; a failing group is split and retried, which costs runs).
  Recommend a maximum of five, so a day like 2026-12-16, with about 40
  merges, takes about two hours instead of seven.
- **3. If the agent cannot add a PR to the queue with a pinned head.**
  Options: the owner adds PRs to the queue by hand from GitHub; or the
  queue is skipped in favor of strict up-to-date checks (Alternatives),
  which the agent can satisfy with REST alone. Recommend deciding after
  WS3 reports.
- **4. Whether to order the tracker (WS4) or accept ejections.** Ordering
  is a one-time rewrite of a shared file and a rule every writer must
  follow; skipping it leaves about two of every five queued PRs ejected
  for a re-sync. Recommend ordering, if WS4's checks hold.

## Risks and testing

- WS1 must not change any PR or push run: `ci-conditions.test.mjs` and
  `ci-gates` tests pin the derived gate list, and a `merge_group` atom
  added to them is the new case.
- WS2 changes a gate that guards merges, so it lands with a planted
  violation per path (a hand merge with no record, a queue merge whose
  comment names another head) recorded in `barwise/docs/adr/probes.json`.
- WS4 rewrites the tracker once; it lands alone, as a tracker-only PR, at
  a quiet moment, and every open PR then needs one local merge with the
  beads driver, which resolves a pure reorder.
- After WS5, the first queued merge is watched end to end: the
  `merge_group` run, the fast-forward, and main's push run including
  `check:merge-record`.

## Non-goals

- No change to what review a merge needs, or who may merge.
- No change to the Copilot review or Tracker conflicts workflows.
- No automatic revert of a red main.
