# VS Code's dbt and code imports merge into a model already at their target

Status: Workstream 1 implemented (barwise-pks stays open for the review of
the CLI half in #1171 to #1173).

Created: 2026-12-19
Last-updated: 2026-12-19
Tracking: barwise-pks
Touches: barwise/packages/vscode/src/commands/ImportTranscriptCommand.ts,
barwise/packages/vscode/src/commands/ImportDbtCommand.ts,
barwise/packages/vscode/src/commands/ImportCodeCommand.ts,
+barwise/packages/vscode/src/commands/mergeImport.ts,
barwise/packages/vscode/tests/unit/importTranscriptTarget.test.ts,
+barwise/packages/vscode/tests/unit/importOntoExisting.test.ts
Plan-reviewed: ff94909e (code-review, pr-review)

## Principle

**Explicit over implicit, applied to the user's own model.** The owner
settled on 2026-12-16 that an import onto an existing model is a merge
that asks about each change (`import-merge-review.spec.md`). The CLI
does that once PRs #1171 to #1173 land, and VS Code's transcript import
already does it with a review list. VS Code's other two palette imports
do not: `Barwise: Import...` (`barwise.import`), with "From dbt Project"
or "From TypeScript/Java/Kotlin Project" picked, writes `<name>.orm.yaml` beside the project with
`workspace.fs.writeFile`, and a file already there is replaced with no
question (`ImportDbtCommand.ts` and `ImportCodeCommand.ts`, step "write
the model"). Re-importing a changed project into a model someone edited
by hand loses those edits.

The MCP server's `import_model` returns the imported model as text and
writes no file, so it has nothing to overwrite and is out of scope.

## Scope

In scope:

- When the dbt or code import's target file holds a model, the system
  shall show the transcript import's review (the changes in review
  order, additions and modifications selected) and write a model holding
  only the changes the user accepts.
- When the target holds comments or is an older format than 4.0, the
  system shall say in the review that accepting writes the whole file as
  format 4.0 and drops its comments, with the count, because the merged
  model is written by the serializer, as the CLI's merge (#1173) and the
  transcript import's are.
- When the review leaves the model unchanged (no changes, or every
  change rejected), the system shall leave the target as it is, open it,
  and say that nothing was written.
- When the target does not read as a model, has unsaved edits in an
  editor, or cannot be read, the system shall leave the target unchanged
  and say why, as the transcript import does (barwise-akb).
- When the target changed on disk between the read and the write, the
  system shall leave the target unchanged and say so.
- When the target is absent or empty, the system shall write the
  imported model to it and open it, as today.
- The review's title and the stop messages name the import's source
  (transcript, dbt project, code project), not always "transcript".

Out of scope:

- The MCP server (writes no file).
- The dbt import's in-place annotation of the project's own YAML, which
  is a different file and unchanged: it is written before the target is
  read, so a stop at the target, or Escape at the name box or the
  review, still leaves those annotations, as today.
- Keeping the target's comments through a merge. That needs a text-level
  merge (the span-edit planner in `model-issues-tab.spec.md`); this spec
  says what is lost instead of losing it silently.
- Asking for the target before the import runs. Both imports are local
  and free, and the target's name comes from the model name asked for
  after the import, so the read happens then.

## Inventory

| Module                                           | Current state                             | Verdict                                                                |
| ------------------------------------------------ | ----------------------------------------- | ---------------------------------------------------------------------- |
| `vscode/src/commands/ImportTranscriptCommand.ts` | reads the target, reviews, merges, writes | review and target helpers move to `mergeImport.ts`; behavior unchanged |
| `vscode/src/commands/ImportDbtCommand.ts`        | writes the target unconditionally         | reads, reviews and merges through `mergeImport.ts`                     |
| `vscode/src/commands/ImportCodeCommand.ts`       | writes the target unconditionally         | same                                                                   |

## Target architecture

```
barwise-vscode/src/commands/mergeImport.ts
  readExistingTarget(uri) -> absent | model | unreadable   (moved as is)
  sameTarget(before, after)                                 (moved as is)
  mergeIntoExisting(existing, incoming)
    -> merged model | NOTHING_TO_WRITE | undefined           (moved from the
       transcript command's private method, with its review list)

ImportDbtCommand, ImportCodeCommand (the transcript import keeps its order,
reading the target before its paid model call)
  name -> target uri -> readExistingTarget
    unreadable: say why, stop
    model: mergeIntoExisting; undefined stops, NOTHING_TO_WRITE opens the file
    absent: the imported model
  before the write: read again; a different file stops the write
```

## Alternatives considered

- **Ask "Overwrite?" when the file exists.** Simpler, but it is the
  `git add .` choice the owner turned down: the only options are all of
  the import or none of it.
- **A shared review in `@barwise/core`.** The review is a VS Code list;
  core already shares what can be shared (`diffModels`, `reviewOrder`,
  `mergeAndValidate`). Moving the list helpers into one module of the
  extension is the duplication fix that stays inside one package.

## Workstreams

### 1. Move the helpers, use them in both imports

`mergeImport.ts` takes the helpers from the transcript command unchanged,
and the dbt and code commands call them. One pull request: the move has
no second caller without the two commands. Tests: the transcript test
keeps passing with its import path moved; a new test runs each of the two
commands against a mocked `vscode` with a target holding a model (merge
written, a hand-added element kept), the same with every change rejected
(file untouched), an unreadable target (nothing written), a dirty editor
(nothing written), a target changed before the write (nothing written)
and no target (written as today).

## API and migration impact

- No public API change; the helpers are internal to the extension.
- Behavior: an existing model file is merged into, not replaced.
- The capability matrix in the root `CLAUDE.md` records reach, and the
  `import` row's reach does not change: every surface can import. MCP's
  `import_model` returns text and writes no file, so it has no target to
  merge into; the row stays as it is.

## Open decisions (for review)

- **Where the review list lives.** Options: a new module in the
  extension (recommended, one package, one copy), or keep it in the
  transcript command and import from there (a command depending on
  another command's file). Recommended: the new module.
- **The dbt import's annotation step.** It writes into the project's
  own YAML before the target is read, so a stop at the target still
  leaves those annotations. Options: leave it (recommended; it is the
  dbt project's file, written today regardless of the target) or move
  the target read ahead of it. Moving it is a larger change to the
  command's order for no protection of the model file.

## Risks and testing

- The merge runs on a model read strictly, as the transcript import's
  does: a target with a dangling reference reads as unreadable and is
  left alone, which is the safe side.
- The dirty-editor check compares paths exactly, so on a case-insensitive
  file system an editor open under a differently cased path is missed.
  That is in today's transcript import too; it moves as is and is filed
  separately.

## Non-goals

- A merge for the CLI or MCP (the CLI's is in #1173; MCP writes nothing).
