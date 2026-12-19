# Saving a diagram layout changes only that layout's lines in the file

Status: Draft -- no workstream implemented

Created: 2026-12-19
Last-updated: 2026-12-19
Tracking: barwise-1062
Touches: barwise/packages/vscode/src/diagram/DiagramPanel.ts,
+barwise/packages/core/src/serialization/diagramLayoutEdit.ts,
barwise/packages/core/src/index.ts,
barwise/packages/core/tests/public/exports.json,
+barwise/packages/core/tests/serialization/diagramLayoutEdit.test.ts,
+barwise/packages/vscode/src/diagram/applyLayoutEdit.ts,
+barwise/packages/vscode/tests/unit/applyLayoutEdit.test.ts

## Principle

**Explicit over implicit, applied to the user's own file.** Saving a
diagram layout is a request to store one layout. Today the diagram panel
answers it by rewriting the whole `.orm.yaml`: `saveLayout`, `saveView`
and `addGhostToView` (`DiagramPanel.ts`, about lines 311, 344 and 376)
read the file from disk, change the model, and write
`OrmYamlSerializer.serialize` over it with `fs.writeFileSync`. The
serializer keeps no comment, so every comment in the file is lost, and
it reformats the rest (`model-issues-tab.spec.md` measured 0 of 76
loadable models round-trip byte for byte, with comments lost from all 21
that had any). The write also goes around the editor: it reads the disk
copy, so unsaved edits in an open editor are not seen, and the change has
no undo.

`storeIds.ts` already solved the same problem for the "Store ids" quick
fix: it splices new lines into the file's own text, and every other byte
stays. This spec does the same for a diagram layout.

## Should the edit be finer than one diagram entry? (resolved: no)

A layout is machine-written: a list of element ids and an x and y for
each. Across the 164 tracked `.orm.yaml` files in the repository, one has
a `diagrams` section, and it holds no comment (measured 2026-12-19 with
the `yaml` lexer over each section's range). Replacing the one entry
being saved keeps every comment outside that entry, which is where people
write them. A key-by-key edit of `positions` would keep comments inside
the entry too, at the cost of a diff engine for maps; nothing in the
corpus needs it. If one appears, the entry-level edit is still correct,
and only that entry's comments are at stake.

## Scope

In scope:

- When a layout or view is saved from the diagram panel of a 4.0 file,
  the system shall change only the text of that layout's entry in
  `model.diagrams`, or add the entry (and the `diagrams` key when absent),
  and leave every other byte of the file as it was.
- When the file is open in an editor, the system shall read the editor's
  text, apply the change as an editor edit (so it can be undone), and
  save the document only if it had no unsaved changes before the edit.
- When the file is older than 4.0 and holds comments, the system shall
  ask before saving, naming the version and the comment count, because
  the save rewrites it as 4.0 and drops them. When it holds none, the
  save rewrites it as today.
- "Add to view" (`addGhostToView`) uses the same path.

Out of scope:

- The Issues tab and its general span-edit planner
  (`model-issues-tab.spec.md`), which this does not need.
- Other whole-file writers (MCP editing tools, the CLI), which already
  write 4.0 on save by design (CLAUDE.md capability matrix).

## Inventory

| Module                                                       | Current state                          | Verdict                                 |
| ------------------------------------------------------------ | -------------------------------------- | --------------------------------------- |
| `vscode/src/diagram/DiagramPanel.ts` `saveLayout`/`saveView` | read disk, serialize model, write disk | call the new edit; apply through editor |
| `vscode/src/diagram/DiagramPanel.ts` `addGhostToView`        | same, errors swallowed                 | same path; errors still non-fatal       |
| `core/src/serialization/storeIds.ts`                         | splices lines, keeps other bytes       | precedent; unchanged                    |
| `core/src/serialization/yaml/diagram.ts`                     | `serializeDiagramLayout`               | reused to produce the entry's fields    |

## Target architecture

```
@barwise/core (pure)
  writeDiagramLayout(yaml, layout) ->
    | { kind: "splice", text, start, end, insert }   // 4.0 file
    | { kind: "rewrite", text, version, comments }   // older file
  - parses with `yaml` parseDocument, finds model.diagrams[name == layout.name]
  - replaces that item's range with the entry written by serializeDiagramLayout,
    at the item's own indentation and line ending; or appends an item; or adds
    `diagrams:` at the end of `model`
  - an older file: the whole-file 4.0 rewrite, with the comment count

barwise-vscode
  applyLayoutEdit(uri, edit) -> WorkspaceEdit.replace on the open document,
    then document.save() only when it was clean before
  DiagramPanel: saveLayout, saveView, addGhostToView read the document's
    text (openTextDocument), build the layout, call writeDiagramLayout,
    confirm a "rewrite" that would drop comments, then applyLayoutEdit
```

## Alternatives considered

- **Re-print through `yaml`'s Document (`parseDocument(t).toString()`).**
  It keeps comments, but reformats the rest: 42 of 84 files unchanged
  even with `lineWidth: 0` (`model-issues-tab.spec.md`). `storeIds.ts`
  tried it first and moved to splicing for this reason.
- **Keep the disk write, splice the text.** Fixes comments, but still
  misses unsaved edits in an open editor and gives no undo. The editor
  edit costs a few lines.
- **Splice older files too.** A 2.0 or 3.0 file would keep its version,
  but the layout's ids come from a model the 4.0 reader built, and this
  spec does not prove they match the older file's own keys. Every other
  editor save already writes 4.0, so the older file takes the same path,
  with a question when it would lose comments.

## Workstreams (each independently shippable)

### 1. `writeDiagramLayout` in core

The pure function and its tests: replace an existing entry, add one to an
existing list, add the `diagrams` key, CRLF files, a comment before and
after the entry kept, a flow `diagrams: []` replaced as a block list, and
an older file reported as a rewrite with its comment count. Exported from
`@barwise/core` and listed in `exports.json`.

### 2. The diagram panel uses it

`applyLayoutEdit` and the three call sites. Tests cover the clean and
dirty document cases with the extension's existing `vscode` test double,
where one exists; otherwise the decision about saving is a pure helper
tested directly.

Both workstreams ship in one pull request: the first has no caller
without the second.

## API and migration impact

- New core export `writeDiagramLayout` and its result type.
- No file format change. A saved 4.0 file differs from before only in
  the one entry.

## Open decisions (for review)

- **A dirty editor.** Options: (a) apply the edit and leave the document
  unsaved, with a message that the layout is in the unsaved file; (b)
  save the whole document, which also saves the user's own unsaved
  edits; (c) refuse until they save. Recommended: (a), because (b)
  saves work the user did not ask to save and (c) adds a step for no
  safety gain.
- **An older file with comments.** Options: ask (a modal naming the
  version and the comment count, with "Rewrite as 4.0" and "Cancel"),
  refuse outright, or rewrite silently as today. Recommended: ask,
  because it is the user's file and the loss is theirs to accept.

## Risks and testing

- Indentation: a list written at a different indent from the
  serializer's (`- name:` at column 2 or 4). The entry is written at the
  item's own column, and tests cover both.
- A `diagrams` entry with a duplicate name: the first match is replaced,
  as `getDiagramLayout` returns the first.
- A file whose `model` mapping is a flow map: reported as a rewrite
  rather than spliced.

## Non-goals

- Keeping comments inside the saved entry itself.
- Changing what the layout contains.
