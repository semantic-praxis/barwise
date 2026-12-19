/**
 * Saving a diagram layout changes only that layout's lines in the file
 * (`docs/specs/diagram-save-splice.spec.md`, barwise-1062): every other
 * byte stays, comments included, and a file a splice cannot place safely
 * is offered as a rewrite or refused.
 */
import { describe, expect, it } from "vitest";
import type { DiagramLayout } from "../../src/model/DiagramLayout.js";
import {
  type DiagramLayoutWrite,
  writeDiagramLayout,
} from "../../src/serialization/diagramLayoutEdit.js";
import { OrmYamlSerializer } from "../../src/serialization/OrmYamlSerializer.js";

const serializer = new OrmYamlSerializer();

/** Two object types, a comment at the top and one in the body. */
const head = `# Header: what depends on this file.
orm_version: "4.0"
model:
  name: M
  object_types:
    # The customer, as Sales names it.
    - { id: Customer, name: Customer, kind: entity, reference_mode: nr }
    - { id: Order, name: Order, kind: entity, reference_mode: nr }
`;

const layout: DiagramLayout = {
  name: "Default",
  positions: { Customer: { x: 10, y: 20 }, Order: { x: 200, y: 20 } },
  orientations: {},
};

function spliced(result: DiagramLayoutWrite) {
  expect(result.kind).toBe("splice");
  if (result.kind !== "splice") throw new Error("not a splice");
  return result;
}

/** The text outside the spliced span is the input's, byte for byte. */
function expectOnlySpanChanged(input: string, result: ReturnType<typeof spliced>) {
  expect(result.text.slice(0, result.start)).toBe(input.slice(0, result.start));
  expect(result.text.slice(result.start + result.insert.length)).toBe(input.slice(result.end));
}

function savedLayout(text: string, name = "Default") {
  return serializer.deserialize(text).getDiagramLayout(name);
}

describe("a 4.0 file with no diagrams", () => {
  it("gains a diagrams key after model's last key, and nothing else changes", () => {
    const result = spliced(writeDiagramLayout(head, layout));
    expectOnlySpanChanged(head, result);
    expect(result.text.startsWith(head)).toBe(true);
    expect(result.text).toContain("  diagrams:\n    - name: Default\n");
    expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
  });

  it("gains a final newline first when the file has none", () => {
    const input = head.trimEnd();
    const result = spliced(writeDiagramLayout(input, layout));
    expect(result.text).toContain("reference_mode: nr }\n  diagrams:");
    expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
  });

  it("keeps CRLF line endings", () => {
    const input = head.replace(/\n/g, "\r\n");
    const result = spliced(writeDiagramLayout(input, layout));
    expectOnlySpanChanged(input, result);
    expect(result.insert).not.toMatch(/[^\r]\n/);
    expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
  });
});

describe("a 4.0 file with diagrams", () => {
  const withDiagrams = (indent: string) =>
    `${head}  diagrams:
${indent}# Laid out by hand for the review.
${indent}- name: Default
${indent}  positions:
${indent}    Customer: { x: 1, y: 2 }
${indent}    Order: { x: 3, y: 4 }
${indent}  # About the Default layout.
${indent}- name: Other
${indent}  elements: [Customer]
# End of file.
`;

  for (const [label, indent] of [["column 4", "    "], ["column 2", "  "]] as const) {
    it(`replaces only the matching entry in a list at ${label}`, () => {
      const input = withDiagrams(indent);
      const result = spliced(writeDiagramLayout(input, layout));
      expectOnlySpanChanged(input, result);
      expect(result.text).toContain("# Laid out by hand for the review.");
      expect(result.text).toContain("# About the Default layout.");
      expect(result.text).toContain("# End of file.");
      expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
      expect(savedLayout(result.text, "Other")?.elements).toEqual(["Customer"]);
    });
  }

  it("replaces an entry in a list at the key's own column", () => {
    const input = `${head}  diagrams:
  - name: Default
    positions: { Customer: { x: 1, y: 2 } }
`;
    const result = spliced(writeDiagramLayout(input, layout));
    expectOnlySpanChanged(input, result);
    expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
  });

  it("adds a new entry after the last one, before a comment that follows it", () => {
    const input = withDiagrams("    ");
    const view: DiagramLayout = {
      name: "Orders",
      elements: ["Order"],
      positions: {},
      orientations: {},
    };
    const result = spliced(writeDiagramLayout(input, view));
    expectOnlySpanChanged(input, result);
    expect(result.text.indexOf("- name: Orders")).toBeLessThan(
      result.text.indexOf("# End of file."),
    );
    expect(savedLayout(result.text, "Orders")?.elements).toEqual(["Order"]);
    expect(savedLayout(result.text)?.positions).toEqual({
      Customer: { x: 1, y: 2 },
      Order: { x: 3, y: 4 },
    });
  });

  it("drops a comment on the same line as the entry's last value, with the entry", () => {
    const input = `${head}  diagrams:
    - name: Default
      positions:
        Customer: { x: 1, y: 2 } # keep left
    # After the entry.
`;
    const result = spliced(writeDiagramLayout(input, layout));
    expect(result.text).not.toContain("# keep left");
    expect(result.text).toContain("# After the entry.");
    expect(result.comments).toBe(1);
  });

  it("keeps the next line its own when the entry ends in a block scalar", () => {
    const input = `${head}  diagrams:
    - positions: { Customer: { x: 1, y: 2 } }
      name: >-
        Default
    - name: Other
      elements: [Customer]
`;
    const result = spliced(writeDiagramLayout(input, layout));
    expectOnlySpanChanged(input, result);
    expect(result.text).toContain("\n    - name: Other\n");
    expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
    expect(savedLayout(result.text, "Other")?.elements).toEqual(["Customer"]);
  });

  it("finds the item's dash past a hyphen in a comment after it", () => {
    const input = `${head}  diagrams:
    - # old-layout copy
      name: Other
      elements: [Customer]
`;
    const result = spliced(writeDiagramLayout(input, layout));
    expectOnlySpanChanged(input, result);
    expect(result.insert).toContain("\n    - name: Default");
  });

  it("replaces a flow entry in a block list whole, braces included", () => {
    const input = `${head}  diagrams:
    - { name: Default, positions: { Customer: { x: 1, y: 2 } } }
    - { name: Other }
`;
    const result = spliced(writeDiagramLayout(input, layout));
    expectOnlySpanChanged(input, result);
    expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
    expect(savedLayout(result.text, "Other")).toBeDefined();
  });

  for (const value of [" []", " [{ name: Other }]"]) {
    it(`turns \`diagrams:${value}\` into one block list`, () => {
      const input = `${head}  diagrams:${value}\n  # Trailing note.\n`;
      const result = spliced(writeDiagramLayout(input, layout));
      expectOnlySpanChanged(input, result);
      expect(result.text.match(/diagrams:/g)).toHaveLength(1);
      expect(result.text).toContain("# Trailing note.");
      expect(savedLayout(result.text)?.positions).toEqual(layout.positions);
      if (value.includes("Other")) expect(savedLayout(result.text, "Other")).toBeDefined();
    });
  }

  it("writes the elements it is given, so a scoped view keeps its list", () => {
    const input = withDiagrams("    ");
    const view: DiagramLayout = {
      name: "Other",
      elements: ["Customer", "Order"],
      positions: {},
      orientations: {},
    };
    const result = spliced(writeDiagramLayout(input, view));
    expect(savedLayout(result.text, "Other")?.elements).toEqual(["Customer", "Order"]);
  });

  it("takes an anchored or aliased entry to the rewrite path", () => {
    const input = `${head}  diagrams:
    - &base
      name: Default
      positions: { Customer: { x: 1, y: 2 } }
    - name: Other
      positions: *pos
  # anchor below
`.replace("{ Customer: { x: 1, y: 2 } }", "&pos { Customer: { x: 1, y: 2 } }");
    expect(writeDiagramLayout(input, layout)).toMatchObject({
      kind: "rewrite",
      reason: "unsafe-text",
    });
  });
});

describe("a file a splice cannot serve", () => {
  it("an older file is offered as a rewrite, with its comment count", () => {
    const older = `# One comment.
orm_version: "3.0"
model:
  name: M
  object_types:
    - { id: Customer, name: Customer, kind: entity, reference_mode: nr }
`;
    const result = writeDiagramLayout(older, { ...layout, positions: {} });
    expect(result).toMatchObject({
      kind: "rewrite",
      version: "3.0",
      comments: 1,
      reason: "older-format",
    });
    if (result.kind === "rewrite") {
      expect(serializer.deserialize(result.text).getDiagramLayout("Default")).toBeDefined();
    }
  });

  it("a 4.0 file whose model is a flow map is offered as a rewrite", () => {
    const flow = `orm_version: "4.0"\nmodel: { name: M }\n`;
    expect(writeDiagramLayout(flow, { ...layout, positions: {} })).toMatchObject({
      kind: "rewrite",
      comments: 0,
      reason: "unsafe-text",
    });
  });

  it.each([
    ["a newer version", `orm_version: "9.0"\nmodel:\n  name: M\n`, "newer"],
    ["no version", `model:\n  name: M\n`, "orm_version"],
    ["an unquoted version", `orm_version: 4.0\nmodel:\n  name: M\n`, "quoted"],
    ["text that does not parse", `orm_version: "4.0"\nmodel: [\n`, "does not parse"],
  ])("%s is refused", (_label, input, reason) => {
    const result = writeDiagramLayout(input, layout);
    expect(result.kind).toBe("refuse");
    if (result.kind === "refuse") expect(result.reason).toContain(reason);
  });

  it.each(["", " ~"])("`diagrams:%s` with no list does not load, and is refused", (value) => {
    const result = writeDiagramLayout(`${head}  diagrams:${value}\n`, layout);
    expect(result.kind).toBe("refuse");
    if (result.kind === "refuse") expect(result.reason).toContain("does not load");
  });

  it("two layouts with one name are refused with the load error", () => {
    const input = `${head}  diagrams:
    - name: Default
    - name: Default
`;
    const result = writeDiagramLayout(input, layout);
    expect(result.kind).toBe("refuse");
    if (result.kind === "refuse") expect(result.reason).toContain("does not load");
  });
});
