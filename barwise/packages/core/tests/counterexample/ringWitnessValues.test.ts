/**
 * barwise-bk0: a ring counterexample must violate its own ring constraint
 * even when the values minted for it repeat.
 *
 * `mintValue` does not promise distinct values for distinct indices. Over
 * a domain where nothing clears both the value constraint and the data
 * type (an enumeration and a range on a boolean, as the model arbitrary
 * draws), it falls back to the domain's own candidates, and index 1 and
 * index 2 can come back equal. The transitive witness (a, b), (b, c) then
 * collapses to (a, b), (b, b), which is transitive, and the law test found
 * a counterexample that tripped nothing of its own (seed 165 over 250
 * runs; the issue reported it as purely reflexive, but a sweep of 100,000
 * models found only this transitive case, and purely reflexive's witness
 * uses a and b alone, which are already checked for equality).
 */
import { describe, expect, it } from "vitest";
import { generateCounterexamples } from "../../src/counterexample/CounterexampleGenerator.js";
import { mintValue } from "../../src/counterexample/values.js";
import { RING_TYPES, type RingType } from "../../src/model/Constraint.js";
import { OrmModel } from "../../src/model/OrmModel.js";
import { RULE_ID } from "../../src/validation/ruleId.js";
import { populationValidationRules } from "../../src/validation/rules/populationValidation.js";
import { graphFor } from "../helpers/graphFor.js";

function ringModel(ringType: RingType): OrmModel {
  const model = new OrmModel({ name: "Probe" });
  const code = model.addObjectType({
    name: "Code",
    kind: "value",
    valueConstraint: { values: ["v2"], ranges: [{ min: "1", max: "5" }] },
    dataType: { name: "boolean" },
  });
  const ft = model.addFactType({
    name: "Code precedes Code",
    roles: [
      { name: "precedes", playerId: code.id },
      { name: "follows", playerId: code.id },
    ],
    readings: ["{0} precedes {1}"],
  });
  ft.addConstraint({ type: "ring", roleId1: ft.roles[0]!.id, roleId2: ft.roles[1]!.id, ringType });
  return model;
}

function ringRulesTripped(model: OrmModel): string[] | undefined {
  const ce = generateCounterexamples(model).find((c) => c.constraintType === "ring");
  if (!ce) return undefined;
  for (const forbidden of ce.forbidden) {
    const pop = model.addPopulation({ factTypeId: forbidden.factTypeId });
    for (const inst of forbidden.instances) pop.addInstance({ roleValues: { ...inst.roleValues } });
  }
  return populationValidationRules(model, graphFor(model)).map((d) => d.ruleId);
}

describe("a ring counterexample over a domain whose minted values repeat", () => {
  it("mints the second and third values equal here, which is the case under test", () => {
    const model = ringModel("transitive");
    const ft = model.factTypes[0]!;
    const role = ft.roles[0]!;
    const [a, b, c] = [0, 1, 2].map((i) => mintValue(role, ft, model, i));
    expect(a).not.toBe(b);
    expect(c).toBe(b);
  });

  it.each(RING_TYPES)("a %s counterexample trips the ring rule", (ringType) => {
    const tripped = ringRulesTripped(ringModel(ringType));
    expect(tripped, `${ringType} yielded no counterexample`).toBeDefined();
    expect(tripped).toContain(RULE_ID.ringViolation);
  });
});
