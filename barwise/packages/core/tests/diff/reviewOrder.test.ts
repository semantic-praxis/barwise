/**
 * The order the merge review walks a diff in. Two surfaces show it --
 * the VS Code QuickPick and the CLI's per-change prompt -- so the order
 * is one function, and these tests are what it promises to both: every
 * actionable change once, unchanged ones never, breaking before caution
 * before safe, and the diff's own order within a level.
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BreakingLevel, DeltaKind, ModelDelta } from "../../src/diff/deltas.js";
import { diffModels } from "../../src/diff/ModelDiff.js";
import { MERGE_DIFF_OPTIONS } from "../../src/diff/ModelMerge.js";
import { reviewOrder } from "../../src/diff/reviewOrder.js";
import { OrmModel } from "../../src/model/OrmModel.js";

/** A delta carrying only what the order reads. */
function delta(kind: DeltaKind, breakingLevel: BreakingLevel, name: string): ModelDelta {
  return {
    kind,
    elementType: "object_type",
    name,
    changes: [],
    changeDescriptions: [],
    breakingLevel,
  } as ModelDelta;
}

describe("reviewOrder", () => {
  it("puts breaking first, then caution, then safe, keeping diff order within a level", () => {
    const deltas = [
      delta("added", "safe", "A"),
      delta("removed", "breaking", "B"),
      delta("unchanged", "safe", "C"),
      delta("modified", "caution", "D"),
      delta("added", "safe", "E"),
      delta("modified", "breaking", "F"),
    ];
    expect(reviewOrder({ deltas })).toEqual([1, 5, 3, 0, 4]);
  });

  it("returns nothing for a diff with no actionable change", () => {
    expect(reviewOrder({ deltas: [] })).toEqual([]);
    expect(reviewOrder({ deltas: [delta("unchanged", "safe", "A")] })).toEqual([]);
  });

  it("is a stable sort by level over the actionable changes, for any diff", () => {
    const kinds: DeltaKind[] = ["added", "modified", "removed", "unchanged"];
    const levels: BreakingLevel[] = ["breaking", "caution", "safe"];
    const rank = (l: BreakingLevel) => levels.indexOf(l);
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom(...kinds),
            level: fc.constantFrom(...levels),
          }),
          { maxLength: 30 },
        ),
        (specs) => {
          const deltas = specs.map((s, i) => delta(s.kind, s.level, `E${i}`));
          const order = reviewOrder({ deltas });
          const actionable = deltas
            .map((d, i) => ({ d, i }))
            .filter(({ d }) => d.kind !== "unchanged")
            .map(({ i }) => i);
          // Every actionable change exactly once, and nothing else.
          expect([...order].sort((a, b) => a - b)).toEqual(actionable);
          // Levels never go back up; ties keep the diff's order.
          for (let k = 1; k < order.length; k++) {
            const prev = deltas[order[k - 1]!]!;
            const next = deltas[order[k]!]!;
            const byLevel = rank(prev.breakingLevel) - rank(next.breakingLevel);
            expect(byLevel < 0 || (byLevel === 0 && order[k - 1]! < order[k]!)).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("orders a real diff's removal ahead of its addition", () => {
    const existing = new OrmModel({ name: "M" });
    existing.addObjectType({
      id: "ot-a",
      name: "Customer",
      kind: "entity",
      referenceMode: "customer_id",
    });
    const incoming = new OrmModel({ name: "M" });
    incoming.addObjectType({
      id: "ot-b",
      name: "Order",
      kind: "entity",
      referenceMode: "order_id",
    });

    const diff = diffModels(existing, incoming, MERGE_DIFF_OPTIONS);
    const order = reviewOrder(diff);
    const shown = order.map((i) => diff.deltas[i]!);

    expect(shown.map((d) => d.kind)).toEqual(["removed", "added"]);
    expect(shown[0]!.breakingLevel).toBe("breaking");
  });
});
