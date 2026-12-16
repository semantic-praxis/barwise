/**
 * The text layout every surface prints a verbalization in (barwise-j82).
 * The CLI and MCP tests pin it end to end; these pin each category's
 * branch directly.
 */
import { describe, expect, it } from "vitest";
import type { Verbalization } from "../../src/verbalization/index.js";
import { layoutVerbalizations } from "../../src/verbalization/index.js";

function row(category: Verbalization["category"], text: string): Verbalization {
  return { segments: [], text, sourceElementId: "x", category };
}

describe("layoutVerbalizations", () => {
  it("indents a constraint line under its fact type", () => {
    expect(
      layoutVerbalizations([
        row("fact_type", "Customer has Name"),
        row("constraint", "Each Customer has exactly one Name"),
      ]),
    ).toBe("Customer has Name\n  Each Customer has exactly one Name");
  });

  it("indents a constraint line under a section heading", () => {
    expect(
      layoutVerbalizations([
        row("section", "Constraints across fact types"),
        row("constraint", "For each Order, at most one of these holds"),
      ]),
    ).toBe("Constraints across fact types\n  For each Order, at most one of these holds");
  });

  it("keeps an object type's cardinality flush left after the last fact type", () => {
    expect(
      layoutVerbalizations([
        row("fact_type", "Order has Total"),
        row("constraint", "Each Order has at most one Total"),
        { ...row("constraint", "There are at most 5 Order"), factTypeIds: [] },
      ]),
    ).toBe("Order has Total\n  Each Order has at most one Total\nThere are at most 5 Order");
  });

  it("keeps a constraint flush left when no heading came before it", () => {
    expect(layoutVerbalizations([row("constraint", "Each A is a B")])).toBe("Each A is a B");
  });

  it("keeps a constraint indented after a subtype line under the same heading", () => {
    expect(
      layoutVerbalizations([
        row("fact_type", "A has B"),
        row("subtype", "Each C is an A"),
        row("constraint", "Each A has at most one B"),
      ]),
    ).toBe("A has B\nEach C is an A\n  Each A has at most one B");
  });

  it("keeps subtype, objectification and open-question lines flush left, even under a heading", () => {
    expect(
      layoutVerbalizations([
        row("fact_type", "Employee has Name"),
        row("subtype", "Manager is a kind of Employee"),
        row("objectification", "Enrollment objectifies Student enrolls in Course"),
        row("open_question", "Is Email unique per Customer?"),
      ]),
    ).toBe(
      "Employee has Name\nManager is a kind of Employee\n"
        + "Enrollment objectifies Student enrolls in Course\n"
        + "Is Email unique per Customer?",
    );
  });

  it("returns an empty string for no rows", () => {
    expect(layoutVerbalizations([])).toBe("");
  });
});
