# VS Code's dbt and code imports merge into a model already at their target

Status: Draft -- no workstream implemented

Created: 2026-12-19
Last-updated: 2026-12-19
Tracking: barwise-pks
Touches: barwise/packages/vscode/src/commands/ImportTranscriptCommand.ts,
barwise/packages/vscode/src/commands/ImportDbtCommand.ts,
barwise/packages/vscode/src/commands/ImportCodeCommand.ts,
+barwise/packages/vscode/src/commands/mergeImport.ts,
barwise/packages/vscode/tests/unit/importTranscriptTarget.test.ts,
+barwise/packages/vscode/tests/unit/importOntoExisting.test.ts

## Principle

**Explicit over implicit, applied to the user's own model.** The owner
settled on 2026-12-16 that an import onto an existing model is a merge
that asks about each change (`import-merge-review.spec.md`). The CLI
does that once PRs #1171 to #1173 land, and VS Code's transcript import
already does it with a review list. VS Code's other two palette imports
do not: "Import from dbt Project" and "Import from TypeScript/Java/Kotlin
Project" write `<name>.orm.yaml` beside the project with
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
  order, additions and modifications selected) and write only what the
  user accepts.
- When the review leaves the model unchanged (no changes, or every
  change rejected), the system shall leave the file as it is and open
  it.
- When the target does not read as a model, has unsaved edits in an
  editor, or cannot be read, the system shall write nothing and say why,
  as the transcript import does (barwise-akb).
- When the target changed on disk between the read and the write, the
  system shall write nothing and say so.
- When there is no target file, or it is empty, the import writes as
  today.

Out of scope:

- The MCP server (writes no file).
- The dbt import's in-place annotation of the project's own YAML, which
  is a different file and unchanged.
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

ImportTranscriptCommand, ImportDbtCommand, ImportCodeCommand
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

## Non-goals

- A merge for the CLI or MCP (the CLI's is in #1173; MCP writes nothing).
