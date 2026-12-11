/**
 * Removing a constraint drops an entity's preferred identifier only when
 * no constraint holds that id any more (barwise-wcg.39l).
 *
 * A 2.0 file or a model built in code can repeat a constraint id, which
 * `structural/duplicate-constraint-id` reports. `removeConstraint` dropped
 * the identifier naming the id even when another constraint still held
 * it, and even when the constraint passed in was not in the model (a
 * stale copy), and `removeFactType` did the same for its own constraints'
 * ids. The entity lost an identifier whose constraint was still there.
 */
import { describe, expect, it } from "vitest";
import type { ExternalConstraint } from "../../src/model/Constraint.js";
import { OrmModel } from "../../src/model/OrmModel.js";

function model(): OrmModel {
  const m = new OrmModel({ name: "M" });
  m.addObjectType({ id: "P", name: "Person", kind: "entity", referenceMode: "nr" });
  m.addObjectType({ id: "N", name: "Name", kind: "value" });
  m.addObjectType({ id: "B", name: "Birthday", kind: "value" });
  m.addFactType({
    id: "f",
    name: "Person has Name",
    roles: [{ id: "f0", name: "has", playerId: "P" }, { id: "f1", name: "of", playerId: "N" }],
    readings: ["{0} has {1}"],
  });
  m.addFactType({
    id: "g",
    name: "Person was born on Birthday",
    roles: [{ id: "g0", name: "born", playerId: "P" }, { id: "g1", name: "on", playerId: "B" }],
    readings: ["{0} was born on {1}"],
  });
  return m;
}

const across = (id: string): ExternalConstraint =>
  ({ type: "external_uniqueness", id, roleIds: ["f1", "g1"] }) as ExternalConstraint;

describe("removing a constraint keeps a preferred identifier whose id is still held", () => {
  it("drops it once the last constraint holding the id goes", () => {
    const m = model();
    const only = m.addConstraint(across("pid"));
    m.setPreferredIdentifier("P", "pid");
    m.removeConstraint(only);
    expect(m.preferredIdentifierOf("P")).toBeUndefined();
  });

  it("keeps it while a repeat of the id remains", () => {
    const m = model();
    const first = m.addConstraint(across("pid"));
    m.addConstraint(across("pid"));
    m.setPreferredIdentifier("P", "pid");
    m.removeConstraint(first);
    expect(m.constraints.map((c) => c.id)).toEqual(["pid"]);
    expect(m.preferredIdentifierOf("P")).toBe("pid");
  });

  it("keeps it when the constraint passed in is not the model's", () => {
    const m = model();
    m.addConstraint(across("pid"));
    m.setPreferredIdentifier("P", "pid");
    m.removeConstraint(across("pid"));
    expect(m.constraints).toHaveLength(1);
    expect(m.preferredIdentifierOf("P")).toBe("pid");
  });

  it("keeps it when a removed fact type's own constraint repeats an id another holds", () => {
    const m = model();
    m.getFactType("f")!.addConstraint({ type: "internal_uniqueness", id: "pid", roleIds: ["f1"] });
    m.getFactType("g")!.addConstraint({ type: "internal_uniqueness", id: "pid", roleIds: ["g1"] });
    m.setPreferredIdentifier("P", "pid");
    m.removeFactType("f");
    expect(m.preferredIdentifierOf("P")).toBe("pid");
    m.removeFactType("g");
    expect(m.preferredIdentifierOf("P")).toBeUndefined();
  });
});
