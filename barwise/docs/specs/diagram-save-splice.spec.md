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
each. People write comments about the model, above and beside the
elements they describe, not inside a block of coordinates the panel
rewrites on every save. Replacing the one entry being saved keeps every
comment outside that entry. A key-by-key edit of `positions` would keep
comments inside the entry too, at the cost of a diff engine for maps.
The repository has no evidence either way: of the 164 tracked
`.orm.yaml` files, the only one with a `diagrams` section is a
malformed test fixture
(`core/tests/fixtures/malformed/3.0/diagram-excess-property.orm.yaml`,
measured 2026-12-19). So this rests on reasoning, and the cost of being
wrong is the comments inside one saved entry.

## Scope

In scope:

- When a layout or view is saved from the diagram panel of a 4.0 file,
  the system shall change only the text of that layout's entry in
  `model.diagrams`, or add the entry (and the `diagrams` key when
  absent), and leave every other byte of the file as it was. The
  replaced text ends at the entry's last value, so a comment after it
  stays.
- When the file is open in an editor, the system shall read the
  editor's text, apply the change as an editor edit (so it can be
  undone), and save the document only if it had no unsaved changes
  before the edit. When it had, the layout stays in the unsaved buffer,
  the panel says so, and the panel marks the layout saved only when the
  document is next saved.
- When the change can only be made by rewriting the whole file (a file
  older than 4.0, or a 4.0 file whose `model` is a flow map), the
  system shall ask first, naming the file's version and how many
  comments the rewrite drops, whatever that count is. Cancel writes
  nothing.
- When the file's version is newer than 4.0 or missing, or its text
  does not parse, the system shall refuse with a message and write
  nothing.
- When the editor's text changes between reading it and applying the
  edit (the user typed while the question was up), the system shall
  compute the edit again from the current text, so an edit is always
  applied to the text it was computed from.
- "Add to view" (`addGhostToView`) uses the same path. On Cancel it
  says nothing was added.
- The panel keeps building the layout as today: it reads the model from
  the editor's text, keeps an existing layout's `elements` on Save
  layout, and appends the ghost on Add to view. `writeDiagramLayout`
  writes the finished layout it is given.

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
    | { kind: "rewrite", text, version, comments }   // older file, or 4.0 flow-map model
    | { kind: "refuse", reason }                     // newer or missing version, unparseable
  - parses with `yaml` parseDocument, finds model.diagrams[name == layout.name]
  - replaces that item from its first key to the end of its last value
    with the entry written by serializeDiagramLayout, at the item's own
    column and line ending; or appends an item after the last one; or adds
    `diagrams:` after the last key of `model`, adding a final newline the
    file lacks first
  - a rewrite: the whole-file 4.0 serialization, with the comment count

barwise-vscode
  applyLayoutEdit(document, result) -> WorkspaceEdit.replace on the document,
    then document.save() only when it was clean before; reports whether it saved
  DiagramPanel: saveLayout, saveView, addGhostToView read document.getText()
    and document.version, build the layout from that text as today, call
    writeDiagramLayout, ask before a rewrite, recompute when the version moved,
    then applyLayoutEdit; markSaved now, or on the document's next save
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

## Workstreams

### 1. `writeDiagramLayout` in core

The pure function and its tests: replace an existing entry (block list
at column 2, column 4, and at the key's own column); add one to an
existing list; add the `diagrams` key, also to a file with no final
newline; CRLF files; a comment before the entry, after its last value at
the item's indentation, and at the list's indentation, all kept; a flow
list (`[]` and `[{name: A}]`) replaced as a block list; an older file and
a flow-map model reported as a rewrite with the comment count; a newer
or missing version and unparseable text refused. Exported from
`@barwise/core` and listed in `exports.json`.

### 2. The diagram panel uses it

`applyLayoutEdit` and the three call sites. `applyLayoutEdit` takes the
document and the result, so its tests use a small fake document
(`getText`, `version`, `isDirty`, `save`) and a fake edit applier,
covering a clean document (saved), a dirty one (not saved), and a
version that moved (recomputed).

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
- **A whole-file rewrite.** Options: ask every time (a modal naming the
  version and the comment count, with "Rewrite as 4.0" and "Cancel"),
  ask only when comments would be lost, refuse outright, or rewrite
  silently as today. Recommended: ask every time, because the rewrite
  reformats every line, and a 2.0 file also loses the flags its read
  drops (barwise-pwn), which this spec does not count. Reporting those
  flags in the question is out of scope here.

## Risks and testing

- Indentation: a list written at a different indent from the
  serializer's (`- name:` at column 2 or 4). The entry is written at the
  item's own column, and tests cover both.
- A `diagrams` entry with a duplicate name: the first match is replaced,
  as `getDiagramLayout` returns the first.
- A file whose `model` mapping is a flow map: reported as a rewrite,
  which asks first.

## Non-goals

- Keeping comments inside the saved entry itself.
- Changing what the layout contains.
