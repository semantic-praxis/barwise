# Saving a diagram layout changes only that layout's lines in the file

Status: Workstreams 1 and 2 implemented (barwise-1062). One deviation
from the plan: `diagrams:` with no value or `~` does not load (the 4.0
format wants a list), so it is refused with the load error rather than
given a block list.

Created: 2026-12-19
Last-updated: 2026-12-19
Tracking: barwise-1062
Touches: barwise/packages/vscode/src/diagram/DiagramPanel.ts,
+barwise/packages/core/src/serialization/diagramLayoutEdit.ts,
barwise/packages/core/src/index.ts,
barwise/packages/core/tests/public/exports.json,
+barwise/packages/core/tests/serialization/diagramLayoutEdit.test.ts
Plan-reviewed: bac55fd9 (code-review, pr-review)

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
that had any).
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

- When a layout or view is saved from the diagram panel of a file the
  current reader reads with no migration step (a 4.0 file today),
  the system shall change only the text of that layout's entry in
  `model.diagrams`, or add the entry (and the `diagrams` key when
  absent; a `diagrams:` key with no value is refused, see Status), and leave every other byte of the file as it was. A
  block entry is replaced from its first key to the end of its last
  value, so a comment on the lines after it stays (a comment on the same
  line as that last value is part of the entry and goes with it); a flow
  entry (`- {name: A}`) is replaced whole, braces included. A new entry
  goes after the last item's last value, before any comment lines that
  follow it. A new `diagrams` key goes after the last key of `model`,
  which is where the 4.0 writer puts it, so a later whole-file save does
  not move it.
- When the matched entry or the `diagrams` node holds an anchor, an
  alias or a merge key, or when the spliced text does not read back to
  the saved layout, the system shall take the rewrite path instead of
  splicing.
- When the file is open in an editor with unsaved changes, the system
  shall refuse, asking the user to save or revert the file first, and
  write nothing. The check runs again after the last question (the view
  name box, the rewrite question), just before the read, since the user
  can type while either is up.
- When the change can only be made by rewriting the whole file (a file
  older than 4.0, or a 4.0 file whose `model` is a flow map), the
  system shall ask first, naming the file's version and how many
  comments the rewrite drops, whatever that count is. Cancel writes
  nothing. The rewrite updates the layout by name (or adds it) and
  refuses when its 4.0 text does not load strictly, so it never writes a
  file the strict reader rejects.
- When the file's version is newer than 4.0 or missing, or its text
  does not parse, or does not load (two layouts with one name are a load
  error), the system shall refuse with a message and write nothing.
- The file is read from disk and written back with no wait in between.
  When the save asked a question, the file is read again after the
  answer, so the edit is always computed from the text it replaces.
- "Add to view" (`addGhostToView`) uses the same path. The promotion
  in the open diagram stands either way, as today. When the view needed
  a write and it was refused or cancelled, the message says the entity is
  in the view for this session only; a show-all view needs no write and
  keeps today's message.
- The panel keeps building the layout as today, from the model read
  from the file: it keeps an existing layout's `elements` on Save
  layout and appends the ghost on Add to view. It reads leniently, as
  `storeIds` does, so a dangling reference does not stop a layout save.
  `writeDiagramLayout` writes the finished layout it is given.

Out of scope:

- The Issues tab and its general span-edit planner
  (`model-issues-tab.spec.md`), which this does not need.
- Other whole-file writers (MCP editing tools, the CLI), which already
  write 4.0 on save by design (CLAUDE.md capability matrix).

## Inventory

| Module                                                       | Current state                          | Verdict                                                |
| ------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------ |
| `vscode/src/diagram/DiagramPanel.ts` `saveLayout`/`saveView` | read disk, serialize model, write disk | splice through `writeDiagramLayout`; refuse when dirty |
| `vscode/src/diagram/DiagramPanel.ts` `addGhostToView`        | same, errors swallowed                 | same path; says when the file was not changed          |
| `core/src/serialization/storeIds.ts`                         | splices lines, keeps other bytes       | precedent; unchanged                                   |
| `core/src/serialization/yaml/diagram.ts`                     | `serializeDiagramLayout`               | reused to produce the entry's fields                   |

## Target architecture

```
@barwise/core (pure)
  writeDiagramLayout(yaml, layout) ->
    | { kind: "splice", text, start, end, insert, comments }     // 4.0 file
    | { kind: "rewrite", text, version, comments,
        reason: "older-format" | "unsafe-text" }                 // older file, or 4.0 text a splice cannot place
    | { kind: "refuse", reason }                                 // newer or missing version, unparseable
  - parses with `yaml` parseDocument, finds model.diagrams[name == layout.name]
  - replaces that item from its first key to the end of its last value
    with the entry written by serializeDiagramLayout, at the item's own
    column and line ending; or appends an item after the last one; or adds
    `diagrams:` after the last key of `model`, adding a final newline the
    file lacks first
  - a rewrite: the whole-file 4.0 serialization, with the comment count

barwise-vscode
  DiagramPanel: saveLayout, saveView, addGhostToView
    - refuse when the file's open document is dirty
    - read the file, build the layout from its lenient model as today
    - writeDiagramLayout; on "rewrite" ask, then read and compute again
    - on "splice" or a confirmed "rewrite", write the result; on "refuse", say why
```

## Alternatives considered

- **Re-print through `yaml`'s Document (`parseDocument(t).toString()`).**
  It keeps comments, but reformats the rest: 42 of 84 files unchanged
  even with `lineWidth: 0` (`model-issues-tab.spec.md`). `storeIds.ts`
  tried it first and moved to splicing for this reason.
- **Apply the change as an editor edit.** A `WorkspaceEdit` on the open
  document would give undo and see unsaved text. The plan review of
  2026-12-19 found what it costs: an edit computed before a modal lands
  at stale offsets when the user types, `WorkspaceEdit` takes no
  version precondition, a dirty buffer needs a "saved later" state that
  undo and revert defeat, and `document.save()` runs format-on-save,
  which reformats the file this spec exists to keep. Each answer raised
  the next question. Refusing a dirty file and writing the disk copy
  removes them all; the cost is no undo, which today's save does not
  have either.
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
list (`[]` and `[{name: A}]`) replaced as a block list; a flow entry in
a block list (`- {name: A}`) replaced whole; `diagrams:` with no value
or `~` given a block list, not a second key; an older file and
a flow-map model reported as a rewrite with the comment count; a newer
or missing version, unparseable text and a duplicate layout name
refused; an anchored or aliased entry taken to the rewrite path; a
same-line comment on the last value and a comment after the last item
placed as Scope says. Exported from
`@barwise/core` and listed in `exports.json`.

### 2. The diagram panel uses it

The three call sites call `writeDiagramLayout` and write its text. The
decisions they add (dirty refusal, the question, the second read) are a
few lines each over VS Code calls; the cases that can corrupt a file are
all in workstream 1's tests.

Both workstreams ship in one pull request: the first has no caller
without the second.

## API and migration impact

- New core export `writeDiagramLayout` and its result type.
- No file format change. A saved 4.0 file differs from before only in
  the one entry.

## Open decisions (for review)

- **A dirty editor.** Options: (a) refuse until the user saves or
  reverts; (b) apply the change to the buffer and leave it unsaved; (c)
  save the whole document, the user's own unsaved edits included.
  Recommended: (a). (b) needs the editor-edit design above, whose costs
  are listed there, and (c) saves work the user did not ask to save.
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
- `diagrams:` with no value or `~`: the file does not load, so the save
  is refused (found while implementing).
- A `diagrams` entry with a duplicate name: the file does not load, so
  the save is refused with the load error.
- A file whose `model` mapping is a flow map: reported as a rewrite,
  which asks first.

## Non-goals

- Keeping comments inside the saved entry itself.
- Changing what the layout contains.
