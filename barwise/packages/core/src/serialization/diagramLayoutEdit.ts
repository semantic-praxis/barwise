/**
 * Writing one diagram layout into a `.orm.yaml` file's own text
 * (`docs/specs/diagram-save-splice.spec.md`, barwise-1062). The diagram
 * panel used to save a layout by serializing the whole model over the
 * file, which keeps no comment and reformats every line. This replaces
 * the one entry in `model.diagrams` instead, or adds it, and every other
 * byte stays, as `storeIds` does for minted ids.
 *
 * A splice is only offered for a file the current reader reads with no
 * migration step: an older file's ids are replayed into 4.0's on load
 * (`OrmYamlSerializer.deserialize`), so a layout keyed by the loaded
 * model's ids would not match the file's own keys. Such a file, and any
 * text a splice cannot place safely, is offered as a whole-file rewrite,
 * which the caller asks about first because it drops comments.
 */

import {
  type Document,
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  type Node,
  type Pair,
  parseDocument,
  stringify,
  visit,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";
import type { DiagramLayout } from "../model/DiagramLayout.js";
import type { OrmModel } from "../model/OrmModel.js";
import { compareCodeUnits } from "../util/compareCodeUnits.js";
import { countComments } from "./comments.js";
import { OrmYamlSerializer, writeDocument40 } from "./OrmYamlSerializer.js";
import { planRead } from "./schemaVersion.js";
import { type OrmYamlDiagramLayout, serializeDiagramLayout } from "./yaml/diagram.js";

/** How a layout can be written into a file, or why it cannot. */
export type DiagramLayoutWrite =
  /** Only `text.slice(start, start + insert.length)` differs from the input's `[start, end)`. */
  | {
    readonly kind: "splice";
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly insert: string;
    /** Comments inside the replaced entry, which go with it. */
    readonly comments: number;
  }
  /** The whole file rewritten as the current format; `comments` is how many it drops. */
  | {
    readonly kind: "rewrite";
    readonly text: string;
    /** The version the file states. */
    readonly version: string;
    readonly comments: number;
    /**
     * Why the entry could not be spliced: the file is an older format, or
     * its text is one a splice cannot place safely (a flow-map `model`, an
     * anchored or aliased `diagrams` entry, a splice that did not read back).
     */
    readonly reason: "older-format" | "unsafe-text";
  }
  /** Nothing can be written; `reason` is a sentence for the user. */
  | { readonly kind: "refuse"; readonly reason: string; };

/**
 * Write `layout` into `yaml`: replace the `model.diagrams` entry with the
 * same name, or add one. Pure: the caller reads and writes the file.
 */
export function writeDiagramLayout(yaml: string, layout: DiagramLayout): DiagramLayoutWrite {
  const doc = parseDocument(yaml);
  if (doc.errors.length > 0) {
    return { kind: "refuse", reason: `The file does not parse: ${doc.errors[0]!.message}` };
  }
  const stated = doc.get("orm_version");
  if (stated === undefined || stated === null) {
    return { kind: "refuse", reason: "The file states no orm_version." };
  }
  if (typeof stated !== "string") {
    // `orm_version: 4.0` unquoted is the number 4; naming it "format 4"
    // would send the user looking for a version that does not exist.
    return { kind: "refuse", reason: "The file's orm_version is not a quoted version string." };
  }
  const version = stated;
  const plan = planRead(version);
  if (!plan.ok) {
    return {
      kind: "refuse",
      reason: plan.reason === "newer"
        ? `The file is format ${version}, newer than this version of barwise reads.`
        : `The file states format ${version}, which this version of barwise does not read.`,
    };
  }

  const serializer = new OrmYamlSerializer();
  let model: OrmModel;
  try {
    model = serializer.deserialize(yaml, { lenient: true });
  } catch (err) {
    return { kind: "refuse", reason: `The file does not load: ${(err as Error).message}` };
  }

  const current = plan.reader === "current" && plan.steps.length === 0;
  if (current) {
    const spliced = splice(yaml, doc, layout);
    if (spliced && readsBack(serializer, model, spliced.text, layout)) return spliced;
  }
  return rewrite(
    serializer,
    model,
    yaml,
    version,
    layout,
    current ? "unsafe-text" : "older-format",
  );
}

/** The whole-file rewrite, refused when its text would not load strictly. */
function rewrite(
  serializer: OrmYamlSerializer,
  model: OrmModel,
  yaml: string,
  version: string,
  layout: DiagramLayout,
  reason: "older-format" | "unsafe-text",
): DiagramLayoutWrite {
  if (model.getDiagramLayout(layout.name)) model.updateDiagramLayout(layout);
  else model.addDiagramLayout(layout);
  let text: string;
  try {
    text = serializer.serialize(model);
    serializer.deserialize(text);
  } catch (err) {
    return {
      kind: "refuse",
      reason: `Rewriting the file as the current format would write a file that does not load: ${
        (err as Error).message
      }`,
    };
  }
  return { kind: "rewrite", text, version, comments: countComments(yaml), reason };
}

/**
 * Whether `text` loads to the model `before` loaded to, with `layout` in
 * place of its namesake: the layout as the writer would state it, every
 * other layout, and everything outside `diagrams`, unchanged.
 */
function readsBack(
  serializer: OrmYamlSerializer,
  before: OrmModel,
  text: string,
  layout: DiagramLayout,
): boolean {
  try {
    const after = serializer.deserialize(text, { lenient: true });
    const expected = before.diagramLayouts.some((d) => d.name === layout.name)
      ? before.diagramLayouts.map((d) => (d.name === layout.name ? layout : d))
      : [...before.diagramLayouts, layout];
    return canonical(withoutDiagrams(after)) === canonical(withoutDiagrams(before))
      && canonical(after.diagramLayouts.map(serializeDiagramLayout))
        === canonical(expected.map(serializeDiagramLayout));
  } catch {
    return false;
  }
}

/** The model as the 4.0 writer states it, less its diagrams. */
function withoutDiagrams(model: OrmModel): Record<string, unknown> {
  const stated: Record<string, unknown> = { ...writeDocument40(model).model };
  delete stated["diagrams"];
  return stated;
}

/** JSON with every object's keys sorted, so key order does not count. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
        Object.entries(v as Record<string, unknown>).sort(([a], [b]) => compareCodeUnits(a, b)),
      )
      : v);
}

type Splice = Extract<DiagramLayoutWrite, { kind: "splice"; }>;

/** The splice, or undefined when the text is not one a splice can place safely. */
function splice(yaml: string, doc: Document, layout: DiagramLayout): Splice | undefined {
  const modelNode = doc.get("model", true);
  if (!isMap(modelNode) || modelNode.flow || modelNode.items.length === 0) return undefined;
  // A key with no text (`: x`, `? `) has no position to write beside.
  if ((modelNode.items as Pair[]).some((p) => !isScalar(p.key) || !p.key.range)) return undefined;
  const eol = yaml.includes("\r\n") ? "\r\n" : "\n";
  const entry = serializeDiagramLayout(layout);
  const pairs = modelNode.items as Pair[];
  const diagramsPair = pairs.find((p) => isScalar(p.key) && p.key.value === "diagrams");

  if (!diagramsPair) {
    // The 4.0 writer puts `diagrams` last among model's keys, so after the
    // last key is where a later whole-file save leaves it.
    const keyColumn = column(yaml, start(pairs[0]!.key as Node));
    const block = [`diagrams:`, ...blockItem(entry, 2)].map((l) => " ".repeat(keyColumn) + l);
    return after(yaml, end(pairs[pairs.length - 1]!), block, eol);
  }

  const value = diagramsPair.value as Node | null;
  if (value && hasSharedNodes(value)) return undefined;
  const keyStart = start(diagramsPair.key as Node);
  const keyColumn = column(yaml, keyStart);

  // `diagrams:` with no value does not load (the format wants a list), so
  // it never reaches here; a flow list does.
  if (!isSeq(value)) return undefined;
  if (value.flow) {
    // A flow list becomes a block list holding what was there, with this
    // layout in it.
    const entries = withEntry(value.toJSON() as OrmYamlDiagramLayout[], entry);
    const lines = [`diagrams:`, ...entries.flatMap((e) => blockItem(e, 2))];
    const text = lines.map((l, i) => (i === 0 ? l : " ".repeat(keyColumn) + l)).join(eol);
    return replace(yaml, keyStart, end(diagramsPair), text);
  }
  if (value.items.length === 0) return undefined;

  const seq = value as YAMLSeq;
  const index = seq.items.findIndex((item) => isMap(item) && item.get("name") === layout.name);
  if (index === -1) {
    const last = seq.items[seq.items.length - 1] as Node;
    const dashColumn = column(yaml, dashBefore(yaml, start(last)));
    const lines = blockItem(entry, 0).map((l) => " ".repeat(dashColumn) + l);
    return after(yaml, contentEnd(last), lines, eol);
  }

  const item = seq.items[index] as YAMLMap;
  const itemStart = start(item);
  const indent = " ".repeat(column(yaml, itemStart));
  const text = entryLines(entry).map((l, i) => (i === 0 ? l : indent + l)).join(eol);
  return replace(yaml, itemStart, withLineComment(yaml, contentEnd(item)), text);
}

/**
 * `offset`, or the end of its line when the rest of the line is only a
 * comment: a comment on the entry's last value describes that value, so
 * it goes with the entry rather than onto whatever line now ends it.
 */
function withLineComment(yaml: string, offset: number): number {
  const lineEnd = yaml.indexOf("\n", offset);
  const stop = lineEnd === -1 ? yaml.length : yaml[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
  return /^[ \t]+#/.test(yaml.slice(offset, stop)) ? stop : offset;
}

/** Whether a node holds an anchor, an alias or a merge key a splice could break. */
function hasSharedNodes(node: Node): boolean {
  let shared = false;
  visit(node, {
    Node(_key, n) {
      if (isAlias(n) || (n as { anchor?: string; }).anchor) shared = true;
    },
    Pair(_key, p) {
      if (isScalar(p.key) && p.key.value === "<<") shared = true;
    },
  });
  return shared;
}

/** A list with `entry` in place of the one with its name, or added at the end. */
function withEntry(
  entries: readonly OrmYamlDiagramLayout[],
  entry: OrmYamlDiagramLayout,
): OrmYamlDiagramLayout[] {
  const i = entries.findIndex((e) => e?.name === entry.name);
  return i === -1 ? [...entries, entry] : entries.map((e, j) => (j === i ? entry : e));
}

/** The entry as block YAML lines, as the 4.0 writer would write it. */
function entryLines(entry: OrmYamlDiagramLayout): string[] {
  return stringify(entry, { lineWidth: 0 }).trimEnd().split("\n");
}

/** The entry as a block list item, its dash at column `dash`. */
function blockItem(entry: OrmYamlDiagramLayout, dash: number): string[] {
  const pad = " ".repeat(dash);
  return entryLines(entry).map((l, i) => (i === 0 ? `${pad}- ${l}` : `${pad}  ${l}`));
}

function replace(yaml: string, from: number, to: number, insert: string): Splice {
  return {
    kind: "splice",
    text: yaml.slice(0, from) + insert + yaml.slice(to),
    start: from,
    end: to,
    insert,
    comments: countComments(yaml.slice(from, to)),
  };
}

/**
 * Insert `lines` after the text ending at `offset`: at the end of that
 * line, so a comment on it stays with it and comment lines after it stay
 * after it. A file with no final newline gets one before the new lines.
 */
function after(yaml: string, offset: number, lines: readonly string[], eol: string): Splice {
  if (offset > 0 && yaml[offset - 1] === "\n") {
    const insert = lines.map((l) => `${l}${eol}`).join("");
    return replace(yaml, offset, offset, insert);
  }
  let lineEnd = yaml.indexOf("\n", offset);
  if (lineEnd === -1) lineEnd = yaml.length;
  else if (yaml[lineEnd - 1] === "\r") lineEnd -= 1;
  const insert = lines.map((l) => `${eol}${l}`).join("");
  return replace(yaml, lineEnd, lineEnd, insert);
}

/** Where a pair's value ends, or its key's when it has none. */
function end(pair: Pair): number {
  const node = (pair.value ?? pair.key) as Node;
  return isMap(node) || isSeq(node) ? contentEnd(node) : node.range![1];
}

/**
 * Where a node's own content ends. A block collection's range runs over
 * the comment lines after its last entry, which belong to whatever
 * follows, so it ends at its last entry's content instead; a flow
 * collection ends at its closing bracket.
 */
function contentEnd(node: Node): number {
  if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length > 0) {
    const last = node.items[node.items.length - 1];
    return isPair(last) ? end(last) : contentEnd(last as Node);
  }
  return node.range![1];
}

function start(node: Node): number {
  return node.range![0];
}

/** The column `offset` sits at on its line. */
function column(yaml: string, offset: number): number {
  return offset - (yaml.lastIndexOf("\n", offset - 1) + 1);
}

/**
 * The offset of the `-` that opens the list item starting at `offset`:
 * the first non-blank character of the nearest line, at or above the
 * item's, that starts with `- `. A hyphen inside a comment between the
 * dash and the item's first key is not it.
 */
function dashBefore(yaml: string, offset: number): number {
  let lineStart = yaml.lastIndexOf("\n", offset - 1) + 1;
  for (;;) {
    const marker = /^[ \t]*-(?=[ \t]|$)/m.exec(yaml.slice(lineStart, offset));
    if (marker && marker.index === 0) return lineStart + marker[0].length - 1;
    if (lineStart === 0) return offset;
    lineStart = yaml.lastIndexOf("\n", lineStart - 2) + 1;
  }
}
