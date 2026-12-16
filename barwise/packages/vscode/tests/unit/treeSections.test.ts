/**
 * The webview's model tree lists a constraint that touches no fact type
 * under Unattached Constraints, as the sidebar does, and the inspector
 * finds it by the same key (barwise-f2r).
 */
import { OrmModel } from "@barwise/core";
import { buildModelSummary } from "@barwise/diagram";
import { describe, expect, it } from "vitest";
import {
  treeSections,
  unattachedConstraintKey,
} from "../../webview/src/components/treeSections.js";

function model(dangling: boolean): OrmModel {
  const m = new OrmModel({ name: "Facilities" });
  m.addObjectType({ id: "ot-room", name: "Room", kind: "entity", referenceMode: "id" });
  m.addObjectType({ id: "ot-nr", name: "RoomNumber", kind: "value" });
  m.addFactType({
    id: "ft-nr",
    name: "Room has RoomNumber",
    roles: [
      { id: "r-room", name: "has", playerId: "ot-room" },
      { id: "r-nr", name: "of", playerId: "ot-nr" },
    ],
    readings: ["{0} has {1}"],
  });
  if (dangling) {
    m.addConstraint({ id: "c-gone", type: "exclusion", roleIds: ["r-gone", "r-lost"] });
    // A constraint with no id keeps none here: no sentence can be built
    // over roles that do not resolve, so the tree keys it by its place.
    m.addConstraint({ type: "external_uniqueness", roleIds: ["r-old"] });
    m.addConstraint({ type: "exclusion", roleIds: ["r-a", "r-b"] });
  }
  return m;
}

function section(summary: ReturnType<typeof buildModelSummary>, key: string) {
  return treeSections(summary).find((s) => s.key === key);
}

describe("webview model tree: unattached constraints", () => {
  it("lists each by its type and what it names, keyed by its id or its place", () => {
    const summary = buildModelSummary(model(true));
    const items = section(summary, "unattached-constraints")?.items ?? [];
    expect(items).toEqual([
      { id: "c-gone", label: "Exclusion (r-gone, r-lost)" },
      { id: "unattached-constraint-1", label: "External uniqueness (r-old)" },
      { id: "unattached-constraint-2", label: "Exclusion (r-a, r-b)" },
    ]);
    // The inspector finds each by the key the tree selected it by.
    expect(summary.unattachedConstraints.map((c, i) => unattachedConstraintKey(c, i)))
      .toEqual(items.map((item) => item.id));
  });

  it("has no items when every constraint touches a fact type", () => {
    expect(section(buildModelSummary(model(false)), "unattached-constraints")?.items).toEqual([]);
  });
});
