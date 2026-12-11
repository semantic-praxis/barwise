/**
 * A spanning constraint over roles the NORMA importer named after their
 * players (barwise-v70).
 *
 * NORMA leaves most roles unnamed, and the importer names each such role
 * after its player (iri-identity 6c). Disjunctive mandatory, exclusion and
 * exclusive-or cut each arm from a reading that opens with the role, and
 * otherwise used the role's name as the predicate -- which for these roles
 * is a noun: "No Car both Car some Person and Car some Person." No reading
 * opens with the role, so the sentence takes the form a binary constraint
 * on such a role already takes: "For each X, ..., that X".
 */
import { describe, expect, it } from "vitest";
import type { Constraint } from "../../src/model/Constraint.js";
import { OrmModel } from "../../src/model/OrmModel.js";
import { ConstraintVerbalizer } from "../../src/verbalization/ConstraintVerbalizer.js";

const verbalizer = new ConstraintVerbalizer();

/** "Person drives Car" and "Person owns Car", forward readings only, roles named as the importer names them. */
function personAndCar(ownsRoleName = "Car") {
  const model = new OrmModel({ name: "Imported" });
  model.addObjectType({ id: "p", name: "Person", kind: "entity", referenceMode: "id" });
  model.addObjectType({ id: "c", name: "Car", kind: "entity", referenceMode: "vin" });
  const drives = model.addFactType({
    name: "Person drives Car",
    roles: [{ name: "Person", playerId: "p" }, { id: "r-driven", name: "Car", playerId: "c" }],
    readings: ["{0} drives {1}"],
  });
  model.addFactType({
    name: "Person owns Car",
    roles: [{ name: "Person", playerId: "p" }, {
      id: "r-owned",
      name: ownsRoleName,
      playerId: "c",
    }],
    readings: ["{0} owns {1}"],
  });
  return { model, drives };
}

describe("a spanning constraint over roles named after their player", () => {
  const roleIds = ["r-driven", "r-owned"];

  it.each(
    [
      ["exclusion", "at most one"],
      ["disjunctive_mandatory", "at least one"],
      ["exclusive_or", "exactly one"],
    ] as const,
  )("says a %s through the readings, with %s of them holding", (type, quantity) => {
    const { model, drives } = personAndCar();
    const c = { type, roleIds } as Constraint;
    expect(verbalizer.verbalize(c, drives, model).text).toBe(
      `For each Car, ${quantity} of the following holds: `
        + "some Person drives that Car; some Person owns that Car.",
    );
  });

  it("takes that form when one role of several is named after its player", () => {
    // The other role's name is a predicate, but one arm cannot be said in
    // the shorter form, and a sentence is in one form or the other.
    const { model, drives } = personAndCar("is owned by");
    const c = { type: "exclusion", roleIds } as Constraint;
    expect(verbalizer.verbalize(c, drives, model).text).toBe(
      "For each Car, at most one of the following holds: "
        + "some Person drives that Car; some Person owns that Car.",
    );
  });

  it("names a role in no fact type by its id, as the shorter form does", () => {
    const { model, drives } = personAndCar();
    const c = { type: "exclusion", roleIds: ["r-driven", "r-gone"] } as Constraint;
    expect(verbalizer.verbalize(c, drives, model).text).toBe(
      "For each Car, at most one of the following holds: some Person drives that Car; r-gone.",
    );
  });

  it("keeps the shorter form when every role's name is a predicate", () => {
    const { model, drives } = personAndCar("is owned by");
    model.factTypes[0]!.roles[1]!.name = "is driven by";
    const c = { type: "exclusion", roleIds } as Constraint;
    expect(verbalizer.verbalize(c, drives, model).text).toBe(
      "No Car both is driven by some Person and is owned by some Person.",
    );
  });
});
