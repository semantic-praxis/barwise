# Import onto an existing model asks about each change, like `git add -p`

Status: In progress -- workstreams 1 to 5 implemented (shared review order;
the review module and `import transcript`; `barwise merge`; the format and
code importers; the docs and capability matrix), pending merge

Created: 2026-12-16
Last-updated: 2026-12-17
Tracking: barwise-pks
Touches: barwise/packages/cli/src/commands/import/transcript.ts,
barwise/packages/cli/src/commands/import/model.ts,
barwise/packages/cli/src/commands/import/dbt.ts,
barwise/packages/cli/src/commands/import/sql.ts,
barwise/packages/cli/src/commands/import/norma.ts,
barwise/packages/cli/src/commands/import/code.ts,
barwise/packages/cli/src/commands/merge.ts,
+barwise/packages/cli/src/workspace/mergeReview.ts,
+barwise/packages/core/src/diff/reviewOrder.ts,
barwise/packages/core/src/diff/index.ts,
barwise/packages/vscode/src/commands/ImportTranscriptCommand.ts,
barwise/packages/cli/tests/commands/, barwise/packages/core/tests/diff/,
barwise/docs/CLI.md, CLAUDE.md
Plan-reviewed: 9649b90c (code-review, pr-review)

## Principle

An import onto a model someone has edited by hand is a merge, and a merge
is a decision about each change. The CLI makes that decision three
different ways today, and none of them asks:

- `barwise import transcript --output <existing>` merges without asking:
  every addition and modification goes in, every removal stays out.
- `barwise merge` does the same.
- `barwise import model`, `dbt`, `sql`, `norma`, `typescript`, `java` and
  `kotlin` with `--output <existing>` overwrite the file. Every element
  gets a fresh id, and hand edits (definitions, fixed readings) are lost
  with no warning (barwise-pks, measured 2026-10-12).

The owner settled the CLI rule on 2026-12-16: a merge should behave like
`git add -p`, not `git add .`. It walks the incoming changes and takes the
ones the user accepts. This is "explicit over implicit" applied to the
user's own model: the tool proposes, and the person decides each change.

Core already supports this. `mergeAndValidate(existing, incoming, diff,
accepted)` takes the set of delta indices the user accepted, and the VS
Code transcript import already builds that set from a review list. The
CLI is the only surface that never lets a person choose.

## Should a run with no terminal take the default answers? (resolved: no)

A merge that runs in CI or under a pipe has nobody to ask. Taking the
default answers there (additions and modifications in, removals out) is
what the CLI does today, and it is the behavior the owner asked to move
away from as the default. A script that wants it should say so. So a
merge with no terminal refuses, writes nothing and names `--yes`, which
answers every prompt with its default. A script that relies on today's
behavior adds one flag; a person who runs the command at a terminal gets
the review.

## Scope

In scope:

- When an import command's `--output` names an existing file, the CLI
  shall merge the import into that file and shall never overwrite it.
  This covers `import transcript`, `model`, `dbt`, `sql`, `norma`,
  `typescript`, `java` and `kotlin`.
- When `--output` names an existing file that is not a readable ORM
  model, the CLI shall refuse before parsing the source and leave the
  file as it was, as `import transcript` does today.
- When a merge runs and both stdin and stderr are terminals, the CLI
  shall show each change and ask whether to apply it.
- When a merge runs and stdin or stderr is not a terminal and `--yes` is
  absent, the CLI shall write nothing, name `--yes` in its message, and
  exit 2.
- When `--yes` is given, the CLI shall apply each change's default answer
  without prompting.
- When the accepted changes produce an invalid model, or the merge itself
  refuses them, the CLI shall show the reasons and offer to review again
  or quit, and shall never write the invalid model.
- `barwise merge` shall use the same review and the same `--yes` flag.

Out of scope:

- MCP and VS Code. The owner noted on 2026-10-13 that those are editing
  tools, where an import should land in the model being edited. Their
  dbt and code importers still overwrite (barwise-pks lists them), and
  that stays open on barwise-pks after this spec lands.
- `import batch`. It writes one model per transcript into
  `--output-dir` for an evaluation sweep, and those files are
  measurement output, not hand-edited models.
- Editing a change before accepting it (git's `e`). A model change has
  no hunk to edit; the user edits the YAML after the merge.

## The prompt

Each change is shown, then one question:

```
[2/9] caution  modified  fact type "Customer places Order"
      reading changed: "places" -> "submits"
      possible synonym of "Customer submits Order" (existing)
Apply this change [Y,n,a,d,q,?]?
```

| Key     | Meaning                                                           |
| ------- | ----------------------------------------------------------------- |
| `y`     | apply this change                                                 |
| `n`     | skip this change                                                  |
| `a`     | apply this change and every remaining addition and modification   |
| `d`     | skip this change and every remaining one                          |
| `q`     | quit; write nothing                                               |
| `?`     | print this table                                                  |
| (Enter) | the default: `y` for an addition or modification, `n` for removal |

The capital letter in the bracket shows the default, so a removal reads
`[y,N,a,d,q,?]`. After `a`, each remaining removal is still asked
about, so no key applies a removal the user did not see. Order is
breaking changes first, then caution, then safe, the order the VS Code
review uses, and within a level the order of `diff.deltas`. Unchanged
deltas are never shown.

After the last answer the CLI prints a one-line count (applied, skipped)
and runs `mergeAndValidate`. If the result is valid it writes the file.
If not, it prints the diagnostics and asks `Review again or quit [r,Q]?`;
`r` restarts the walk with the previous answers as each prompt's default.

## Inventory

| Module                                             | Current state                                     | Verdict                                       |
| -------------------------------------------------- | ------------------------------------------------- | --------------------------------------------- |
| `cli/src/commands/import/transcript.ts`            | reads existing `--output`, merges adds and mods   | calls the shared review                       |
| `cli/src/commands/merge.ts`                        | merges adds and mods, writes stdout or `--output` | calls the shared review                       |
| `cli/src/commands/import/{model,dbt,sql,norma}.ts` | `writeOutput` over any existing file              | read existing `--output`, call shared review  |
| `cli/src/commands/import/code.ts`                  | `writeOutput` over any existing file              | read existing `--output`, call shared review  |
| `cli/src/workspace/mergeReview.ts`                 | does not exist                                    | new: the walk, the prompt, the no-TTY refusal |
| `core/src/diff/reviewOrder.ts`                     | does not exist; VS Code orders deltas inline      | new: the shared order, pure                   |
| `vscode/src/commands/ImportTranscriptCommand.ts`   | groups deltas by breaking level in `reviewDeltas` | uses `reviewOrder`; behavior unchanged        |
| `core/src/diff/ModelMerge.ts`                      | `mergeAndValidate` takes an accepted set          | unchanged                                     |
| `cli/src/workspace/io.ts`                          | `writeOutput` writes a file or stdout             | unchanged                                     |

`import batch` and the MCP server's `import_model` and `merge_models`
look affected and are not: the first is out of scope above, and the
second and third keep their current non-interactive policy.

## Target architecture

```
@barwise/core/diff
  reviewOrder(diff) -> number[]       pure: actionable delta indices,
                                      breaking, caution, safe; stable
  mergeAndValidate(...)               unchanged

@barwise/cli workspace/mergeReview.ts
  defaultAnswer(delta) -> boolean     add/modify yes, remove no
  reviewMerge(existing, incoming, diff, io, target) -> MergeOutcome
      io = { interactive: boolean, assumeYes: boolean,
             ask(line): Promise<string>, say(text): void }
      MergeOutcome = merged(model) | unchanged | quit
                   | refused(exitCode, reason)
  io built from process.stdin/stderr with node:readline; tests pass a
  scripted io, so the walk is tested without a terminal

commands (transcript, model, dbt, sql, norma, code, merge)
  existing --output? -> read it (refuse if unreadable)
                     -> diffModels -> reviewMerge -> write or exit
  no existing file   -> write as today
```

`reviewMerge` owns every branch in one place, so the eight commands that
call it cannot disagree about what a refusal, a quit or `--yes` means.
That is the reason for one module over eight inline copies of the
transcript code.

## Alternatives considered

- **Merge without asking, or refuse without `--force` (the two options
  first offered).** The owner chose neither: the first decides for the
  user, and the second makes the user choose between a clobber and
  nothing.
- **A checklist screen (the VS Code QuickPick, in the terminal).** It
  needs a terminal UI library for a multi-select list, which is a
  dependency for something `node:readline` and one question per change
  already do, and it does not match the `git add -p` habit the owner
  named.
- **Take the defaults when there is no terminal.** Resolved above: it
  keeps today's quiet behavior as the default in exactly the place
  nobody is watching.
- **Put the walk in core.** The walk reads a terminal, which is I/O, and
  core stays pure (`docs/adr/determinism-in-core.md`). Only the order,
  which both surfaces need, goes in core.

## Workstreams (each independently shippable)

### 1. Shared review order in core

Add `reviewOrder(diff)` with tests, and switch the VS Code review to it.
VS Code behavior does not change. This lands the one copy that two
surfaces must agree on before the CLI becomes the second user.

### 2. The review module and `import transcript`

Add `workspace/mergeReview.ts` with the walk, the prompt, `--yes` and the
no-terminal refusal, tested with a scripted `io`. Switch `import
transcript` to it and add `--yes`. The existing transcript tests run
without a terminal, so they pass `--yes` and keep asserting today's
merge result; new tests cover each key, the order, the invalid-result
loop, `q`, and the refusal.

### 3. `barwise merge`

Switch it to `reviewMerge` and add `--yes`. The merged model still goes
to stdout unless `--output` is given; prompts go to stderr, so piping
stdout to a file still allows a review at a terminal.

### 4. The format and code importers

`import model`, `dbt`, `sql`, `norma`, `typescript`, `java` and `kotlin`
read an existing `--output` and call `reviewMerge` instead of
overwriting. This is the workstream that stops the silent overwrite. A
re-import of a changed warehouse schema is the dbt and DDL user's main
loop, so it is also where the review earns the most.

### 5. Docs and the capability matrix

`docs/CLI.md` describes the review, `--yes` and the refusal under each
import command and `merge`. The root `CLAUDE.md` capability matrix
`merge` row says the CLI reviews each change and MCP and VS Code do not.
This can ride with workstream 4 or land alone.

## API and migration impact

- New core export: `reviewOrder` from `@barwise/core/diff`. No existing
  export changes.
- CLI: `--yes` on `import transcript`, `model`, `dbt`, `sql`, `norma`,
  `typescript`, `java`, `kotlin` and `merge`.
- Breaking for scripts: a script that runs `import transcript --output
  <existing>` or `barwise merge` with no terminal now exits 2 until it
  adds `--yes`. A script that imports a format onto an existing file
  used to overwrite it and now needs `--yes` and gets a merge; a script
  that wants the old overwrite deletes the file first.
- No change to the `.orm.yaml` format, to MCP, or to VS Code behavior.

## Open decisions (for review)

The owner decided all four on 2026-12-16, each as recommended.

- **The flag's name.** Decided: `--yes`. It answers every prompt with
  its default, which is yes for additions and modifications and no for
  removals. `--accept-all` read as if it applied removals too, which it
  does not.
- **Exit code for the no-terminal refusal.** Decided: 2. The command
  line is missing a flag this context needs, and a command line the CLI
  rejects exits 2. The alternative was 1, the code the transcript
  import's other refusals use today.
- **Exit code for `q`.** Decided: 0, with "Nothing written." The user
  chose it; it is not an error. Ctrl-C keeps the shell's 130.
- **A way to apply removals without prompting.** Decided: none. A script
  that wants an exact replacement deletes the file and imports again;
  that keeps the one destructive path visible.

## Risks and testing

- The no-terminal check is the risky line: a CI run that misreads itself
  as interactive would hang on a prompt. The check reads
  `process.stdin.isTTY` and `process.stderr.isTTY` together, and a test
  runs each command under a pipe with an existing `--output` and asserts
  the exit 2 refusal and an untouched file.
- Today's transcript and merge results must not change under `--yes`:
  the existing tests keep their assertions and only gain the flag.
- Workstream 4 changes what an import onto an existing file does. A test
  per format imports, hand-edits a definition, re-imports with `--yes`,
  and asserts the definition survives and element ids are kept.
- A merge can refuse an accepted set (name clashes, owner changes,
  coincident ids). The walk treats that like an invalid result: show the
  reason, offer review again.

## Non-goals

- No change to how deltas are computed or matched (`diffModels`,
  `--matching content`).
- No interactive review on MCP or in VS Code beyond what VS Code already
  has.
- No new dependency: the prompt uses `node:readline`.
