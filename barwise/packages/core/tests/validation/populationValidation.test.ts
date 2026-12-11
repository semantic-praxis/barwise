/**
 * Tests for population validation rules.
 *
 * Covers:
 *   - Dangling fact type references
 *   - Internal uniqueness constraint violations
 *   - Value constraint violations
 *   - Frequency constraint violations
 *   - Exclusion constraint violations
 *   - Exclusive-or constraint violations
 *   - Subset constraint violations
 *   - Equality constraint violations
 *   - Ring constraint violations (all 8 ring types)
 *   - Valid populations produce no diagnostics
 */
import { describe, expect, it } from "vitest";
import type { ValueRange } from "../../src/model/ObjectType.js";
import { OrmModel } from "../../src/model/OrmModel.js";
import { populationValidationRules } from "../../src/validation/rules/populationValidation.js";
import { graphFor, unresolvedDiagnostics } from "../helpers/graphFor.js";

/**
 * Build a model with "Customer places Order" fact type and configurable
 * constraints for testing.
 */
function makeOrderModel(options?: {
  uniqueness?: "role1" | "role2" | "spanning";
  valueConstraint?: { roleId: string; values: string[]; ranges?: ValueRange[]; };
  frequency?: { roleId: string; min: number; max: number | "unbounded"; };
}): OrmModel {
  const model = new OrmModel({ name: "Test" });
  const customer = model.addObjectType({
    name: "Customer",
    kind: "entity",
    referenceMode: "customer_id",
  });
  const order = model.addObjectType({
    name: "Order",
    kind: "entity",
    referenceMode: "order_number",
  });

  const constraints: Parameters<typeof model.addFactType>[0]["constraints"] = [];

  if (options?.uniqueness === "role1") {
    constraints.push({ type: "internal_uniqueness", roleIds: ["r1"] });
  } else if (options?.uniqueness === "role2") {
    constraints.push({ type: "internal_uniqueness", roleIds: ["r2"] });
  } else if (options?.uniqueness === "spanning") {
    constraints.push({
      type: "internal_uniqueness",
      roleIds: ["r1", "r2"],
    });
  }

  if (options?.valueConstraint) {
    constraints.push({
      type: "value_constraint",
      roleId: options.valueConstraint.roleId,
      values: options.valueConstraint.values,
      ...(options.valueConstraint.ranges
        ? { ranges: options.valueConstraint.ranges }
        : {}),
    });
  }

  if (options?.frequency) {
    constraints.push({
      type: "frequency",
      roleIds: [options.frequency.roleId],
      min: options.frequency.min,
      max: options.frequency.max,
    });
  }

  model.addFactType({
    name: "Customer places Order",
    roles: [
      { name: "places", playerId: customer.id, id: "r1" },
      { name: "is placed by", playerId: order.id, id: "r2" },
    ],
    readings: ["{0} places {1}"],
    constraints,
  });

  return model;
}

describe("populationValidationRules", () => {
  describe("valid populations", () => {
    it("produces no diagnostics for a valid population", () => {
      const model = makeOrderModel({ uniqueness: "role2" });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O123" } });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O124" } });
      pop.addInstance({ roleValues: { r1: "C002", r2: "O125" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });

    it("produces no diagnostics when no populations exist", () => {
      const model = makeOrderModel();
      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });

    it("produces no diagnostics for empty population", () => {
      const model = makeOrderModel({ uniqueness: "role2" });
      const ft = model.getFactTypeByName("Customer places Order")!;
      model.addPopulation({ factTypeId: ft.id });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });
  });

  describe("dangling fact type reference", () => {
    it("reports error for population referencing nonexistent fact type", () => {
      const model = makeOrderModel();
      const ft = model.getFactTypeByName("Customer places Order")!;
      // Add a valid population first, then remove the fact type.
      // Since OrmModel.addPopulation validates, we need to add before removing.
      const pop = model.addPopulation({ factTypeId: ft.id });
      model.removeFactType(ft.id);

      // The check moved into `graphOf`; the diagnostic id did not move
      // with it, because that id is what a consumer reads.
      const diags = unresolvedDiagnostics(model);
      expect(diags).toHaveLength(1);
      expect(diags[0]!.ruleId).toBe("population/dangling-fact-type");
      expect(diags[0]!.elementId).toBe(pop.id);
    });
  });

  describe("uniqueness violations", () => {
    it("reports single-role uniqueness violation", () => {
      const model = makeOrderModel({ uniqueness: "role2" });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({
        id: "inst-1",
        roleValues: { r1: "C001", r2: "O123" },
      });
      pop.addInstance({
        id: "inst-2",
        roleValues: { r1: "C002", r2: "O123" },
      }); // Duplicate on r2

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1);
      expect(diags[0]!.ruleId).toBe("population/uniqueness-violation");
      expect(diags[0]!.message).toContain("inst-2");
      expect(diags[0]!.message).toContain("inst-1");
    });

    it("reports spanning uniqueness violation", () => {
      const model = makeOrderModel({ uniqueness: "spanning" });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({
        id: "inst-1",
        roleValues: { r1: "C001", r2: "O123" },
      });
      pop.addInstance({
        id: "inst-2",
        roleValues: { r1: "C001", r2: "O123" },
      }); // Exact duplicate

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1);
      expect(diags[0]!.ruleId).toBe("population/uniqueness-violation");
    });

    it("does not report spanning uniqueness for distinct combinations", () => {
      const model = makeOrderModel({ uniqueness: "spanning" });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O123" } });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O124" } });
      pop.addInstance({ roleValues: { r1: "C002", r2: "O123" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });

    it("reports multiple uniqueness violations", () => {
      const model = makeOrderModel({ uniqueness: "role1" });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "C001", r2: "O123" } });
      pop.addInstance({ id: "inst-2", roleValues: { r1: "C001", r2: "O124" } });
      pop.addInstance({ id: "inst-3", roleValues: { r1: "C001", r2: "O125" } });

      const diags = populationValidationRules(model, graphFor(model));
      // inst-2 and inst-3 both duplicate inst-1's r1 value
      expect(diags).toHaveLength(2);
      expect(diags.every((d) => d.ruleId === "population/uniqueness-violation")).toBe(true);
    });
  });

  describe("value constraint violations", () => {
    it("reports value not in allowed set", () => {
      const model = makeOrderModel({
        valueConstraint: { roleId: "r1", values: ["C001", "C002", "C003"] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({
        id: "inst-1",
        roleValues: { r1: "C999", r2: "O123" },
      });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1);
      expect(diags[0]!.ruleId).toBe("population/value-constraint-violation");
      expect(diags[0]!.message).toContain("C999");
      expect(diags[0]!.message).toContain("C001");
    });

    it("accepts values within a range and rejects values outside it", () => {
      const model = makeOrderModel({
        valueConstraint: { roleId: "r1", values: [], ranges: [{ min: "1", max: "10" }] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "in", roleValues: { r1: "5", r2: "O1" } });
      pop.addInstance({ id: "lo", roleValues: { r1: "0", r2: "O2" } });
      pop.addInstance({ id: "hi", roleValues: { r1: "11", r2: "O3" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(2);
      expect(diags.map((d) => d.message).join(" ")).toContain('"0"');
      expect(diags.map((d) => d.message).join(" ")).toContain('"11"');
    });

    it("respects exclusive range bounds", () => {
      const model = makeOrderModel({
        valueConstraint: {
          roleId: "r1",
          values: [],
          ranges: [{ min: "0", max: "100", maxInclusive: false }],
        },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "edge", roleValues: { r1: "100", r2: "O1" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1); // 100 excluded by exclusive upper bound
    });

    it("respects an exclusive lower bound", () => {
      const model = makeOrderModel({
        valueConstraint: {
          roleId: "r1",
          values: [],
          ranges: [{ min: "0", max: "100", minInclusive: false }],
        },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "edge", roleValues: { r1: "0", r2: "O1" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1); // 0 excluded by exclusive lower bound
    });

    it("compares against a range lexically when the value is not numeric", () => {
      const model = makeOrderModel({
        valueConstraint: {
          roleId: "r1",
          values: [],
          ranges: [{ min: "B", max: "D" }],
        },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "in", roleValues: { r1: "C", r2: "O1" } });
      pop.addInstance({ id: "lo", roleValues: { r1: "A", r2: "O2" } });
      pop.addInstance({ id: "hi", roleValues: { r1: "E", r2: "O3" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(2);
      expect(diags.map((d) => d.message).join(" ")).toContain('"A"');
      expect(diags.map((d) => d.message).join(" ")).toContain('"E"');
    });

    it("respects exclusive bounds when comparing lexically", () => {
      const model = makeOrderModel({
        valueConstraint: {
          roleId: "r1",
          values: [],
          ranges: [{ min: "B", max: "D", minInclusive: false, maxInclusive: false }],
        },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "min-edge", roleValues: { r1: "B", r2: "O1" } });
      pop.addInstance({ id: "max-edge", roleValues: { r1: "D", r2: "O2" } });

      const diags = populationValidationRules(model, graphFor(model));
      // Both edges are excluded by the exclusive bounds.
      expect(diags).toHaveLength(2);
    });

    it("ignores an instance missing the constrained role's value", () => {
      const model = makeOrderModel({
        valueConstraint: { roleId: "r1", values: ["C001"] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r2: "O123" } }); // r1 absent entirely

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/value-constraint-violation",
      );
      expect(diags).toHaveLength(0);
    });

    it("never flags a type-level value constraint (no role id)", () => {
      const model = makeOrderModel({
        valueConstraint: { roleId: undefined as unknown as string, values: ["C001"] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C999", r2: "O123" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/value-constraint-violation",
      );
      expect(diags).toHaveLength(0);
    });

    it("passes when value is in allowed set", () => {
      const model = makeOrderModel({
        valueConstraint: { roleId: "r1", values: ["C001", "C002"] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O123" } });
      pop.addInstance({ roleValues: { r1: "C002", r2: "O124" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });

    it("reports multiple value violations", () => {
      const model = makeOrderModel({
        valueConstraint: { roleId: "r1", values: ["C001"] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C002", r2: "O123" } });
      pop.addInstance({ roleValues: { r1: "C003", r2: "O124" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(2);
    });
  });

  describe("frequency violations", () => {
    it("reports when value appears fewer times than minimum", () => {
      const model = makeOrderModel({
        frequency: { roleId: "r1", min: 2, max: 5 },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O123" } }); // C001 appears once

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1);
      expect(diags[0]!.ruleId).toBe("population/frequency-violation");
      expect(diags[0]!.message).toContain("1 time(s)");
      expect(diags[0]!.message).toContain("minimum is 2");
    });

    it("reports when value appears more times than maximum", () => {
      const model = makeOrderModel({
        frequency: { roleId: "r1", min: 1, max: 2 },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O123" } });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O124" } });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O125" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(1);
      expect(diags[0]!.ruleId).toBe("population/frequency-violation");
      expect(diags[0]!.message).toContain("3 time(s)");
      expect(diags[0]!.message).toContain("maximum is 2");
    });

    it("reports a multi-role frequency violation over a value combination", () => {
      const model = new OrmModel({ name: "Test" });
      const room = model.addObjectType({
        name: "Room",
        kind: "entity",
        referenceMode: "room_id",
      });
      const slot = model.addObjectType({
        name: "TimeSlot",
        kind: "entity",
        referenceMode: "slot_id",
      });
      const ft = model.addFactType({
        name: "Room is booked for TimeSlot",
        roles: [
          { name: "is booked for", playerId: room.id, id: "r1" },
          { name: "books", playerId: slot.id, id: "r2" },
        ],
        readings: ["{0} is booked for {1}"],
        constraints: [{ type: "frequency", roleIds: ["r1", "r2"], min: 1, max: 1 }],
      });
      const pop = model.addPopulation({ factTypeId: ft.id });
      // Same (Room, TimeSlot) pair booked twice -> exceeds max 1.
      pop.addInstance({ roleValues: { r1: "R1", r2: "T1" } });
      pop.addInstance({ roleValues: { r1: "R1", r2: "T1" } });
      // A distinct pair is fine.
      pop.addInstance({ roleValues: { r1: "R1", r2: "T2" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/frequency-violation",
      );
      expect(diags).toHaveLength(1);
      expect(diags[0]!.message).toContain("combination");
      expect(diags[0]!.message).toContain("maximum is 1");
    });

    it("passes when frequency is within bounds", () => {
      const model = makeOrderModel({
        frequency: { roleId: "r1", min: 2, max: 3 },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O123" } });
      pop.addInstance({ roleValues: { r1: "C001", r2: "O124" } });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });

    it("ignores an instance with an incomplete value combination", () => {
      const model = new OrmModel({ name: "Test" });
      const room = model.addObjectType({
        name: "Room",
        kind: "entity",
        referenceMode: "room_id",
      });
      const slot = model.addObjectType({
        name: "TimeSlot",
        kind: "entity",
        referenceMode: "slot_id",
      });
      const ft = model.addFactType({
        name: "Room is booked for TimeSlot",
        roles: [
          { name: "is booked for", playerId: room.id, id: "r1" },
          { name: "books", playerId: slot.id, id: "r2" },
        ],
        readings: ["{0} is booked for {1}"],
        constraints: [{ type: "frequency", roleIds: ["r1", "r2"], min: 1, max: 1 }],
      });
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "R1" } }); // r2 missing: not a full tuple

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/frequency-violation",
      );
      expect(diags).toHaveLength(0);
    });

    it("does nothing for a frequency constraint with no constrained roles", () => {
      const model = new OrmModel({ name: "Test" });
      const room = model.addObjectType({
        name: "Room",
        kind: "entity",
        referenceMode: "room_id",
      });
      const ft = model.addFactType({
        name: "Room is active",
        roles: [{ name: "is active", playerId: room.id, id: "r1" }],
        readings: ["{0} is active"],
      });
      // addConstraint bypasses the fact-type constructor's validation, so
      // this exercises the defensive empty-roleIds guard directly.
      ft.addConstraint({ type: "frequency", roleIds: [], min: 1, max: 1 });
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "R1" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/frequency-violation",
      );
      expect(diags).toHaveLength(0);
    });

    it("allows unbounded max", () => {
      const model = makeOrderModel({
        frequency: { roleId: "r1", min: 1, max: "unbounded" },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      for (let i = 0; i < 100; i++) {
        pop.addInstance({ roleValues: { r1: "C001", r2: `O${i}` } });
      }

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags).toHaveLength(0);
    });
  });

  describe("combined constraints", () => {
    it("reports violations from multiple constraint types simultaneously", () => {
      const model = makeOrderModel({
        uniqueness: "role2",
        valueConstraint: { roleId: "r1", values: ["C001", "C002"] },
      });
      const ft = model.getFactTypeByName("Customer places Order")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      // Violates value constraint (C999) AND uniqueness (duplicate O123)
      pop.addInstance({
        id: "inst-1",
        roleValues: { r1: "C001", r2: "O123" },
      });
      pop.addInstance({
        id: "inst-2",
        roleValues: { r1: "C999", r2: "O123" },
      });

      const diags = populationValidationRules(model, graphFor(model));
      // One uniqueness + one value constraint violation
      expect(diags).toHaveLength(2);
      const ruleIds = new Set(diags.map((d) => d.ruleId));
      expect(ruleIds).toContain("population/uniqueness-violation");
      expect(ruleIds).toContain("population/value-constraint-violation");
    });
  });

  // -----------------------------------------------------------------------
  // Phase 2 constraint population validation
  // -----------------------------------------------------------------------

  describe("exclusion violations", () => {
    it("reports when same value appears in multiple excluded roles", () => {
      const model = makeSelfRefModel({
        exclusion: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      // P001 appears in both r1 and r2 -- violates exclusion.
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const excl = diags.filter(
        (d) => d.ruleId === "population/exclusion-violation",
      );
      expect(excl).toHaveLength(1);
      expect(excl[0]!.message).toContain("P001");
    });

    it("passes when values in excluded roles are distinct", () => {
      const model = makeSelfRefModel({
        exclusion: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ roleValues: { r1: "P003", r2: "P004" } });

      const diags = populationValidationRules(model, graphFor(model));
      const excl = diags.filter(
        (d) => d.ruleId === "population/exclusion-violation",
      );
      expect(excl).toHaveLength(0);
    });

    it("reports a person that plays both excluded roles in different instances", () => {
      // Checked across the population, not within one instance (owner,
      // 2026-10-19): the per-instance reading saw nothing wrong here.
      const model = makeSelfRefModel({
        exclusion: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ roleValues: { r1: "P002", r2: "P003" } });

      const excl = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/exclusion-violation",
      );
      expect(excl).toHaveLength(1);
      expect(excl[0]!.message).toContain(`"P002" plays 2 of the excluded roles`);
    });
  });

  describe("exclusive-or violations", () => {
    // An exclusive-or is about objects across the population, not about one
    // fact instance (owner, 2026-10-19): each Person must play exactly one
    // of the two roles somewhere.
    it("reports a person that plays neither role", () => {
      const model = makeSelfRefModel({
        exclusiveOr: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });
      // P009 exists -- it has a name -- and plays neither role.
      const person = model.getObjectTypeByName("Person")!;
      const name = model.addObjectType({ name: "Name", kind: "value" });
      const hasName = model.addFactType({
        name: "Person has Name",
        roles: [
          { id: "rn1", name: "has", playerId: person.id },
          { id: "rn2", name: "is of", playerId: name.id },
        ],
        readings: ["{0} has {1}"],
      });
      model.addPopulation({ factTypeId: hasName.id }).addInstance({
        roleValues: { rn1: "P009", rn2: "Ann" },
      });

      const diags = populationValidationRules(model, graphFor(model));
      const xor = diags.filter(
        (d) => d.ruleId === "population/exclusive-or-violation",
      );
      expect(xor).toHaveLength(1);
      expect(xor[0]!.message).toContain(`"P009" plays 0 of them`);
    });

    it("reports a person that plays both roles, in different instances", () => {
      const model = makeSelfRefModel({
        exclusiveOr: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ roleValues: { r1: "P002", r2: "P003" } });

      const diags = populationValidationRules(model, graphFor(model));
      const xor = diags.filter(
        (d) => d.ruleId === "population/exclusive-or-violation",
      );
      expect(xor).toHaveLength(1);
      expect(xor[0]!.message).toContain(`"P002" plays 2 of them`);
    });

    it("reports a person that plays both roles in a sample population", () => {
      // "Plays more than one" is present data: a sample is positive
      // evidence, so it can make that half fire. Only "plays none", which
      // reads the universe, leaves samples out.
      const model = makeSelfRefModel({
        exclusiveOr: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id, sample: true });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ roleValues: { r1: "P002", r2: "P003" } });

      const xor = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/exclusive-or-violation",
      );
      expect(xor.map((d) => d.message)).toEqual([
        expect.stringContaining(`"P002" plays 2 of them`),
      ]);
    });

    it("passes an instance that fills both roles with different people", () => {
      // The per-instance reading flagged this; each person plays one role.
      const model = makeSelfRefModel({
        exclusiveOr: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      model.addPopulation({ factTypeId: ft.id }).addInstance({
        roleValues: { r1: "P001", r2: "P002" },
      });

      const diags = populationValidationRules(model, graphFor(model));
      expect(diags.filter((d) => d.ruleId === "population/exclusive-or-violation")).toEqual([]);
    });

    it("passes when exactly one exclusive-or role is played", () => {
      const model = makeSelfRefModel({
        exclusiveOr: { roleIds: ["r1", "r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001" } });
      pop.addInstance({ roleValues: { r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const xor = diags.filter(
        (d) => d.ruleId === "population/exclusive-or-violation",
      );
      expect(xor).toHaveLength(0);
    });
  });

  describe("subset violations", () => {
    it("reports when subset tuple has no match in superset", () => {
      const model = makeSelfRefModel({
        subset: { subsetRoleIds: ["r1"], supersetRoleIds: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      // r1 has "P001" but r2 has "P002" -- P001 not in superset.
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const sub = diags.filter(
        (d) => d.ruleId === "population/subset-violation",
      );
      expect(sub).toHaveLength(1);
      expect(sub[0]!.message).toContain("tuple [P001] in roles [r1] has no match in roles [r2]");
    });

    // Checked across the whole population, local or spanning (owner,
    // 2026-10-20, barwise-h2a).
    it("does not report an instance that leaves the subset role unfilled", () => {
      const model = makeSelfRefModel({
        subset: { subsetRoleIds: ["r1"], supersetRoleIds: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      model.addPopulation({ factTypeId: ft.id }).addInstance({ roleValues: { r2: "P001" } });

      const sub = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/subset-violation",
      );
      expect(sub).toEqual([]);
    });

    it("shows a two-role tuple as its values, not its key", () => {
      const model = makeSelfRefModel({
        subset: { subsetRoleIds: ["r1", "r2"], supersetRoleIds: ["r2", "r1"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      model.addPopulation({ factTypeId: ft.id }).addInstance({
        roleValues: { r1: "P001", r2: "P002" },
      });

      const [sub] = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/subset-violation",
      );
      expect(sub!.message).toContain("tuple [P001, P002] in roles [r1, r2]");
      expect(sub!.message).not.toContain("\0");
    });

    it("finds the superset tuple in another population of the same fact type", () => {
      const model = makeSelfRefModel({
        subset: { subsetRoleIds: ["r1"], supersetRoleIds: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      model.addPopulation({ factTypeId: ft.id }).addInstance({
        roleValues: { r1: "P001", r2: "P002" },
      });
      model.addPopulation({ factTypeId: ft.id }).addInstance({
        roleValues: { r1: "P003", r2: "P001" },
      });

      const sub = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/subset-violation",
      );
      // P001 and P003 play r1; only P003 is missing from r2.
      expect(sub.map((d) => d.message)).toEqual([
        expect.stringContaining("tuple [P003] in roles [r1]"),
      ]);
    });

    it("passes when all subset tuples exist in superset", () => {
      const model = makeSelfRefModel({
        subset: { subsetRoleIds: ["r1"], supersetRoleIds: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      // r1="P001", r2="P001" -- subset value P001 exists in superset.
      pop.addInstance({ roleValues: { r1: "P001", r2: "P001" } });
      pop.addInstance({ roleValues: { r1: "P002", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const sub = diags.filter(
        (d) => d.ruleId === "population/subset-violation",
      );
      expect(sub).toHaveLength(0);
    });

    it("validates multi-role subset tuples", () => {
      // Both roles form subset and superset sequences.
      const model = makeSelfRefModel({
        subset: { subsetRoleIds: ["r1", "r2"], supersetRoleIds: ["r2", "r1"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      // (r1=A, r2=B): subset tuple = (A, B), superset tuple = (B, A).
      // Does (A, B) appear in superset set? Superset has (B, A). No match.
      pop.addInstance({ id: "inst-1", roleValues: { r1: "A", r2: "B" } });

      const diags = populationValidationRules(model, graphFor(model));
      const sub = diags.filter(
        (d) => d.ruleId === "population/subset-violation",
      );
      expect(sub).toHaveLength(1);
    });
  });

  describe("equality violations", () => {
    it("reports when tuple sets differ", () => {
      const model = makeSelfRefModel({
        equality: { roleIds1: ["r1"], roleIds2: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      // r1 has {P001}, r2 has {P002} -- not equal.
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const eq = diags.filter(
        (d) => d.ruleId === "population/equality-violation",
      );
      // P001 not in r2 set AND P002 not in r1 set.
      expect(eq.map((d) => d.message)).toEqual([
        "Equality constraint is violated: tuple [P001] in roles [r1] has no match in roles [r2].",
        "Equality constraint is violated: tuple [P002] in roles [r2] has no match in roles [r1].",
      ]);
    });

    // Checked across the whole population, as subset is (barwise-h2a).
    it("does not report an instance that leaves one side unfilled", () => {
      const model = makeSelfRefModel({
        equality: { roleIds1: ["r1"], roleIds2: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P001" } });
      pop.addInstance({ roleValues: { r2: "P001" } });

      const eq = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/equality-violation",
      );
      expect(eq).toEqual([]);
    });

    it("finds the matching tuple in another population of the same fact type", () => {
      const model = makeSelfRefModel({
        equality: { roleIds1: ["r1"], roleIds2: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      model.addPopulation({ factTypeId: ft.id }).addInstance({
        roleValues: { r1: "P001", r2: "P002" },
      });
      model.addPopulation({ factTypeId: ft.id }).addInstance({
        roleValues: { r1: "P002", r2: "P001" },
      });

      const eq = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/equality-violation",
      );
      // Each side holds {P001, P002} across the two populations.
      expect(eq).toEqual([]);
    });

    it("passes when tuple sets are identical", () => {
      const model = makeSelfRefModel({
        equality: { roleIds1: ["r1"], roleIds2: ["r2"] },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P001" } });
      pop.addInstance({ roleValues: { r1: "P002", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const eq = diags.filter(
        (d) => d.ruleId === "population/equality-violation",
      );
      expect(eq).toHaveLength(0);
    });
  });

  describe("ring constraint violations", () => {
    it("irreflexive: reports self-loop", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "irreflexive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(1);
      expect(ring[0]!.message).toContain("irreflexive");
    });

    it("irreflexive: passes for distinct values", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "irreflexive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });

    it("asymmetric: reports reverse pair", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "asymmetric" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ id: "inst-2", roleValues: { r1: "P002", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring.length).toBeGreaterThan(0);
      expect(ring[0]!.message).toContain("asymmetric");
    });

    it("asymmetric: reports self-loop (implies irreflexive)", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "asymmetric" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(1);
      expect(ring[0]!.message).toContain("asymmetric");
    });

    it("antisymmetric: reports mutual pair with distinct values", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "antisymmetric" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ id: "inst-2", roleValues: { r1: "P002", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring.length).toBeGreaterThan(0);
      expect(ring[0]!.message).toContain("antisymmetric");
    });

    it("antisymmetric: allows self-loop (a, a)", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "antisymmetric" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });

    it("symmetric: reports missing reverse pair", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "symmetric" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(1);
      expect(ring[0]!.message).toContain("symmetric");
    });

    it("symmetric: passes when reverse pair exists", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "symmetric" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P002" } });
      pop.addInstance({ roleValues: { r1: "P002", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });

    it("intransitive: reports when transitive closure exists", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "intransitive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "A", r2: "B" } });
      pop.addInstance({ roleValues: { r1: "B", r2: "C" } });
      pop.addInstance({ roleValues: { r1: "A", r2: "C" } }); // violates intransitive

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring.length).toBeGreaterThan(0);
      expect(ring[0]!.message).toContain("intransitive");
    });

    it("intransitive: passes when no transitive closure", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "intransitive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "A", r2: "B" } });
      pop.addInstance({ roleValues: { r1: "B", r2: "C" } });
      // No (A, C) -- intransitive is satisfied.

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });

    it("transitive: reports missing transitive closure", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "transitive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "A", r2: "B" } });
      pop.addInstance({ roleValues: { r1: "B", r2: "C" } });
      // Missing (A, C) violates transitivity.

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring.length).toBeGreaterThan(0);
      expect(ring[0]!.message).toContain("transitive");
    });

    it("transitive: passes when closure is complete", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "transitive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "A", r2: "B" } });
      pop.addInstance({ roleValues: { r1: "B", r2: "C" } });
      pop.addInstance({ roleValues: { r1: "A", r2: "C" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });

    it("acyclic: reports cycle", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "acyclic" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "A", r2: "B" } });
      pop.addInstance({ roleValues: { r1: "B", r2: "C" } });
      pop.addInstance({ roleValues: { r1: "C", r2: "A" } }); // cycle A->B->C->A

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(1);
      expect(ring[0]!.message).toContain("acyclic");
      expect(ring[0]!.message).toContain("cycle");
    });

    it("acyclic: passes for DAG", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "acyclic" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "A", r2: "B" } });
      pop.addInstance({ roleValues: { r1: "B", r2: "C" } });
      pop.addInstance({ roleValues: { r1: "A", r2: "C" } }); // DAG, no cycle

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });

    it("purely_reflexive: reports non-self-loop", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "purely_reflexive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ id: "inst-1", roleValues: { r1: "P001", r2: "P002" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(1);
      expect(ring[0]!.message).toContain("purely reflexive");
    });

    it("purely_reflexive: passes for self-loop", () => {
      const model = makeSelfRefModel({
        ring: { roleId1: "r1", roleId2: "r2", ringType: "purely_reflexive" },
      });
      const ft = model.getFactTypeByName("Person is parent of Person")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { r1: "P001", r2: "P001" } });

      const diags = populationValidationRules(model, graphFor(model));
      const ring = diags.filter((d) => d.ruleId === "population/ring-violation");
      expect(ring).toHaveLength(0);
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers for Phase 2 constraint tests
// ---------------------------------------------------------------------------

import {
  type Constraint,
  isExternalConstraint,
  isInternalConstraint,
  type RingType,
} from "../../src/model/Constraint.js";

/**
 * Build a model with a self-referencing "Person is parent of Person" fact type.
 * Both roles are played by the same object type, making it suitable for
 * ring, exclusion, exclusive-or, subset, and equality constraint testing.
 */
function makeSelfRefModel(options?: {
  exclusion?: { roleIds: string[]; };
  exclusiveOr?: { roleIds: string[]; };
  subset?: { subsetRoleIds: string[]; supersetRoleIds: string[]; };
  equality?: { roleIds1: string[]; roleIds2: string[]; };
  ring?: { roleId1: string; roleId2: string; ringType: RingType; };
}): OrmModel {
  const model = new OrmModel({ name: "Test" });
  const person = model.addObjectType({
    name: "Person",
    kind: "entity",
    referenceMode: "person_id",
  });

  const constraints: Constraint[] = [];

  if (options?.exclusion) {
    constraints.push({
      type: "exclusion",
      roleIds: options.exclusion.roleIds,
    });
  }

  if (options?.exclusiveOr) {
    constraints.push({
      type: "exclusive_or",
      roleIds: options.exclusiveOr.roleIds,
    });
  }

  if (options?.subset) {
    constraints.push({
      type: "subset",
      subsetRoleIds: options.subset.subsetRoleIds,
      supersetRoleIds: options.subset.supersetRoleIds,
    });
  }

  if (options?.equality) {
    constraints.push({
      type: "equality",
      roleIds1: options.equality.roleIds1,
      roleIds2: options.equality.roleIds2,
    });
  }

  if (options?.ring) {
    constraints.push({
      type: "ring",
      roleId1: options.ring.roleId1,
      roleId2: options.ring.roleId2,
      ringType: options.ring.ringType,
    });
  }

  model.addFactType({
    name: "Person is parent of Person",
    roles: [
      { name: "is parent of", playerId: person.id, id: "r1" },
      { name: "is child of", playerId: person.id, id: "r2" },
    ],
    readings: ["{0} is parent of {1}"],
    constraints: constraints.filter(isInternalConstraint),
  });
  for (const c of constraints.filter(isExternalConstraint)) model.addConstraint(c);

  return model;
}

describe("value comparison violations", () => {
  function makeComparisonModel(operator: "<" | "<=" | "=" | "<>" | ">=" | ">") {
    const model = new OrmModel({ name: "Test" });
    const trip = model.addObjectType({
      name: "Trip",
      kind: "entity",
      referenceMode: "trip_id",
    });
    const day = model.addObjectType({ name: "Day", kind: "value" });
    const ft = model.addFactType({
      name: "Trip runs",
      roles: [
        { name: "for", playerId: trip.id, id: "r0" },
        { name: "from", playerId: day.id, id: "r1" },
        { name: "to", playerId: day.id, id: "r2" },
      ],
      readings: ["{0} runs from {1} to {2}"],
      constraints: [
        { type: "value_comparison", roleId1: "r1", roleId2: "r2", operator },
      ],
    });
    return { model, ft };
  }

  it("passes when the numeric comparison holds and flags when it does not", () => {
    const { model, ft } = makeComparisonModel("<=");
    const pop = model.addPopulation({ factTypeId: ft.id });
    pop.addInstance({ id: "ok", roleValues: { r0: "T1", r1: "1", r2: "5" } });
    pop.addInstance({ id: "bad", roleValues: { r0: "T2", r1: "9", r2: "3" } });

    const diags = populationValidationRules(model, graphFor(model));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.ruleId).toBe("population/value-comparison-violation");
    expect(diags[0]!.message).toContain("bad");
  });

  it("compares lexically when values are not numbers", () => {
    const { model, ft } = makeComparisonModel("<");
    const pop = model.addPopulation({ factTypeId: ft.id });
    pop.addInstance({ id: "ok", roleValues: { r0: "T1", r1: "apple", r2: "banana" } });
    pop.addInstance({ id: "bad", roleValues: { r0: "T2", r1: "cherry", r2: "banana" } });

    const diags = populationValidationRules(model, graphFor(model));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.message).toContain("bad");
  });

  it("evaluates '=', '<>', and '>' correctly, including a lexical tie", () => {
    const eq = makeComparisonModel("=");
    const eqPop = eq.model.addPopulation({ factTypeId: eq.ft.id });
    eqPop.addInstance({ id: "same", roleValues: { r0: "T1", r1: "apple", r2: "apple" } });
    eqPop.addInstance({ id: "diff", roleValues: { r0: "T2", r1: "apple", r2: "banana" } });
    const eqDiags = populationValidationRules(eq.model, graphFor(eq.model));
    expect(eqDiags).toHaveLength(1);
    expect(eqDiags[0]!.message).toContain("diff");

    const ne = makeComparisonModel("<>");
    const nePop = ne.model.addPopulation({ factTypeId: ne.ft.id });
    nePop.addInstance({ id: "same", roleValues: { r0: "T1", r1: "5", r2: "5" } });
    const neDiags = populationValidationRules(ne.model, graphFor(ne.model));
    expect(neDiags).toHaveLength(1);
    expect(neDiags[0]!.message).toContain("same");

    const gt = makeComparisonModel(">");
    const gtPop = gt.model.addPopulation({ factTypeId: gt.ft.id });
    gtPop.addInstance({ id: "ok", roleValues: { r0: "T1", r1: "9", r2: "3" } });
    gtPop.addInstance({ id: "bad", roleValues: { r0: "T2", r1: "1", r2: "5" } });
    const gtDiags = populationValidationRules(gt.model, graphFor(gt.model));
    expect(gtDiags).toHaveLength(1);
    expect(gtDiags[0]!.message).toContain("bad");
  });

  it("ignores instances missing either compared role", () => {
    const { model, ft } = makeComparisonModel(">=");
    const pop = model.addPopulation({ factTypeId: ft.id });
    pop.addInstance({ id: "partial", roleValues: { r0: "T1", r1: "5" } });

    // The value-comparison check itself skips the partial instance; the
    // incompleteness is reported once, by its own named rule.
    const diags = populationValidationRules(model, graphFor(model));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.ruleId).toBe("population/incomplete-instance");
  });
});

describe("incomplete instances", () => {
  it("reports each instance missing a role value, naming the unfilled role players", () => {
    const model = new OrmModel({ name: "Test" });
    const dept = model.addObjectType({
      name: "Department",
      kind: "entity",
      referenceMode: "department_code",
    });
    const name = model.addObjectType({
      name: "DepartmentName",
      kind: "value",
      dataType: { name: "text", length: 100 },
    });
    const ft = model.addFactType({
      name: "Department has DepartmentName",
      roles: [
        { name: "has", playerId: dept.id, id: "r1" },
        { name: "is of", playerId: name.id, id: "r2" },
      ],
      readings: ["{0} has {1}", "{1} is of {0}"],
      constraints: [
        { type: "internal_uniqueness", roleIds: ["r1"] },
      ] as never,
    });
    const pop = model.addPopulation({ factTypeId: ft.id });
    pop.addInstance({ id: "i1", roleValues: { r2: "Payroll" } });
    pop.addInstance({ id: "i2", roleValues: { r2: "Field Operations" } });
    pop.addInstance({ id: "i3", roleValues: { r1: "D1", r2: "Legal" } });

    const incomplete = populationValidationRules(model, graphFor(model)).filter(
      (d) => d.ruleId === "population/incomplete-instance",
    );
    expect(incomplete).toHaveLength(2);
    expect(incomplete[0]!.severity).toBe("error");
    expect(incomplete[0]!.message).toContain("Department");
  });
});

describe("unknown role keys", () => {
  // barwise-1001: barwise-945's key axis. Customer has Rating, as measured
  // in 945's notes.
  function rated(roleValues: Record<string, string>) {
    const model = new OrmModel({ name: "Test" });
    const customer = model.addObjectType({
      name: "Customer",
      kind: "entity",
      referenceMode: "customer_id",
    });
    const rating = model.addObjectType({ name: "Rating", kind: "value" });
    const ft = model.addFactType({
      name: "Customer has Rating",
      roles: [
        { name: "has", playerId: customer.id, id: "r0" },
        { name: "is of", playerId: rating.id, id: "r1" },
      ],
      readings: ["{0} has {1}", "{1} is of {0}"],
    });
    model.addPopulation({ factTypeId: ft.id }).addInstance({ id: "i1", roleValues });
    return model;
  }
  const unknownKeys = (model: OrmModel) =>
    populationValidationRules(model, graphFor(model)).filter(
      (d) => d.ruleId === "population/unknown-role-key",
    );

  it("reports a key that is no role of the instance's fact type, naming it", () => {
    const diags = unknownKeys(rated({ r0: "C1", r1: "2", extra: "x" }));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.severity).toBe("error");
    expect(diags[0]!.elementId).toBe("i1");
    expect(diags[0]!.message).toBe(
      `Population instance "i1" of fact type "Customer has Rating" has a value under "extra", which is no role of that fact type. Every key of an instance must be one of its fact type's role ids.`,
    );
  });

  it("reports a role id of another fact type, beside the missing role it stands for", () => {
    // r9 is a real role, of Customer is born in Country; a key borrowed
    // from it is still no role of Customer has Rating.
    const model = rated({ r0: "C1", r9: "2" });
    const customer = model.getObjectTypeByName("Customer")!;
    const country = model.addObjectType({ name: "Country", kind: "value" });
    model.addFactType({
      name: "Customer is born in Country",
      roles: [
        { name: "is born in", playerId: customer.id, id: "r8" },
        { name: "is birthplace of", playerId: country.id, id: "r9" },
      ],
      readings: ["{0} is born in {1}", "{1} is birthplace of {0}"],
    });
    const diags = populationValidationRules(model, graphFor(model)).map((d) => d.ruleId);
    expect(diags).toContain("population/unknown-role-key");
    expect(diags).toContain("population/incomplete-instance");
  });

  it("lists every unknown key of an instance in one finding", () => {
    const diags = unknownKeys(rated({ r0: "C1", r1: "2", a: "x", b: "y" }));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.message).toContain(`has values under "a", "b", which are no roles`);
  });

  it("stays silent on a conforming tuple", () => {
    const model = rated({ r0: "C1", r1: "2" });
    expect(populationValidationRules(model, graphFor(model))).toEqual([]);
  });
});

describe("deontic modality", () => {
  function violatingModel(modality: "alethic" | "deontic") {
    const model = new OrmModel({ name: "Test" });
    const trip = model.addObjectType({
      name: "Trip",
      kind: "entity",
      referenceMode: "trip_id",
    });
    const day = model.addObjectType({ name: "Day", kind: "value" });
    const ft = model.addFactType({
      name: "Trip runs",
      roles: [
        { name: "for", playerId: trip.id, id: "r0" },
        { name: "from", playerId: day.id, id: "r1" },
        { name: "to", playerId: day.id, id: "r2" },
      ],
      readings: ["{0} runs from {1} to {2}"],
      constraints: [
        { type: "value_comparison", roleId1: "r1", roleId2: "r2", operator: "<=", modality },
      ],
    });
    const pop = model.addPopulation({ factTypeId: ft.id });
    pop.addInstance({ id: "bad", roleValues: { r0: "T1", r1: "9", r2: "3" } });
    return model;
  }

  it("an alethic violation is an error", () => {
    const m = violatingModel("alethic");
    const diags = populationValidationRules(m, graphFor(m));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.severity).toBe("error");
  });

  it("a deontic violation is a warning", () => {
    const m = violatingModel("deontic");
    const diags = populationValidationRules(m, graphFor(m));
    expect(diags).toHaveLength(1);
    expect(diags[0]!.severity).toBe("warning");
  });

  describe("cardinality violations", () => {
    function makeDeptModel(
      cardinality?: { min: number; max: number | "unbounded"; },
    ): OrmModel {
      const model = new OrmModel({ name: "Test" });
      const dept = model.addObjectType({
        name: "Department",
        kind: "entity",
        referenceMode: "dept_id",
        cardinality,
      });
      const code = model.addObjectType({ name: "Code", kind: "value" });
      model.addFactType({
        name: "Department has Code",
        roles: [
          { name: "has", playerId: dept.id, id: "d1" },
          { name: "of", playerId: code.id, id: "c1" },
        ],
        readings: ["{0} has {1}"],
      });
      return model;
    }

    function makePromoModel(modality?: "deontic"): OrmModel {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      model.addFactType({
        name: "Promotion is active",
        roles: [{ name: "is active", playerId: promo.id, id: "p1" }],
        readings: ["{0} is active"],
        constraints: [{ type: "cardinality", roleId: "p1", min: 0, max: 2, modality }],
      });
      return model;
    }

    it("flags an object type whose population exceeds its max cardinality", () => {
      const model = makeDeptModel({ min: 0, max: 2 });
      const ft = model.getFactTypeByName("Department has Code")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { d1: "D1", c1: "X" } });
      pop.addInstance({ roleValues: { d1: "D2", c1: "Y" } });
      pop.addInstance({ roleValues: { d1: "D3", c1: "Z" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/object-cardinality-violation",
      );
      expect(diags).toHaveLength(1);
      expect(diags[0]!.severity).toBe("error");
      expect(diags[0]!.message).toContain("at most 2");
    });

    it("flags an object type whose population falls short of its min cardinality", () => {
      const model = makeDeptModel({ min: 3, max: "unbounded" });
      const ft = model.getFactTypeByName("Department has Code")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { d1: "D1", c1: "X" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/object-cardinality-violation",
      );
      expect(diags).toHaveLength(1);
      expect(diags[0]!.message).toContain("at least 3");
    });

    it("accepts an object-type population within its cardinality bound", () => {
      const model = makeDeptModel({ min: 2, max: 10 });
      const ft = model.getFactTypeByName("Department has Code")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { d1: "D1", c1: "X" } });
      pop.addInstance({ roleValues: { d1: "D2", c1: "Y" } });

      expect(populationValidationRules(model, graphFor(model))).toHaveLength(0);
    });

    it("does not flag an object-type cardinality when no population exists", () => {
      const model = makeDeptModel({ min: 2, max: 10 });
      expect(populationValidationRules(model, graphFor(model))).toHaveLength(0);
    });

    it("flags a unary role played by more instances than its max", () => {
      const model = makePromoModel();
      const ft = model.getFactTypeByName("Promotion is active")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { p1: "P1" } });
      pop.addInstance({ roleValues: { p1: "P2" } });
      pop.addInstance({ roleValues: { p1: "P3" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/unary-role-cardinality-violation",
      );
      expect(diags).toHaveLength(1);
      expect(diags[0]!.severity).toBe("error");
    });

    it("downgrades a deontic unary-role cardinality violation to a warning", () => {
      const model = makePromoModel("deontic");
      const ft = model.getFactTypeByName("Promotion is active")!;
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { p1: "P1" } });
      pop.addInstance({ roleValues: { p1: "P2" } });
      pop.addInstance({ roleValues: { p1: "P3" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/unary-role-cardinality-violation",
      );
      expect(diags).toHaveLength(1);
      expect(diags[0]!.severity).toBe("warning");
    });

    it("skips a unary-role cardinality constraint when the role has no population data", () => {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      model.addFactType({
        name: "Promotion is active",
        roles: [{ name: "is active", playerId: promo.id, id: "p1" }],
        readings: ["{0} is active"],
        constraints: [{ type: "cardinality", roleId: "p1", min: 1, max: 5 }],
      });
      // No population added at all.

      expect(populationValidationRules(model, graphFor(model))).toHaveLength(0);
    });

    it("flags a unary role played by fewer instances than its min", () => {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      const ft = model.addFactType({
        name: "Promotion is active",
        roles: [{ name: "is active", playerId: promo.id, id: "p1" }],
        readings: ["{0} is active"],
        constraints: [{ type: "cardinality", roleId: "p1", min: 3, max: "unbounded" }],
      });
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { p1: "P1" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/unary-role-cardinality-violation",
      );
      expect(diags).toHaveLength(1);
      expect(diags[0]!.message).toContain("requires at least 3");
    });

    it("accepts a unary-role population within its cardinality bound", () => {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      const ft = model.addFactType({
        name: "Promotion is active",
        roles: [{ name: "is active", playerId: promo.id, id: "p1" }],
        readings: ["{0} is active"],
        constraints: [{ type: "cardinality", roleId: "p1", min: 1, max: 5 }],
      });
      const pop = model.addPopulation({ factTypeId: ft.id });
      pop.addInstance({ roleValues: { p1: "P1" } });
      pop.addInstance({ roleValues: { p1: "P2" } });

      expect(populationValidationRules(model, graphFor(model))).toHaveLength(0);
    });

    it("reports min- and max-violating cardinality constraints added in code under their filled ids", () => {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      const underMin = model.addFactType({
        name: "Promotion is featured",
        roles: [{ name: "is featured", playerId: promo.id, id: "p1" }],
        readings: ["{0} is featured"],
      });
      // addConstraint fills a missing id, as the fact type constructor
      // does (barwise-nkq), so each diagnostic names its constraint.
      underMin.addConstraint({ type: "cardinality", roleId: "p1", min: 3, max: "unbounded" });
      const underPop = model.addPopulation({ factTypeId: underMin.id });
      underPop.addInstance({ roleValues: { p1: "P1" } });

      // A distinct role id: this fixture reused "p1" across both fact
      // types, which the graph now refuses (structural/duplicate-role-id)
      // and which was never what this test is about.
      const overMax = model.addFactType({
        name: "Promotion is discounted",
        roles: [{ name: "is discounted", playerId: promo.id, id: "p2" }],
        readings: ["{0} is discounted"],
      });
      overMax.addConstraint({ type: "cardinality", roleId: "p2", min: 0, max: 1 });
      const overPop = model.addPopulation({ factTypeId: overMax.id });
      overPop.addInstance({ roleValues: { p2: "P1" } });
      overPop.addInstance({ roleValues: { p2: "P2" } });

      const diags = populationValidationRules(model, graphFor(model)).filter(
        (d) => d.ruleId === "population/unary-role-cardinality-violation",
      );
      expect(diags).toHaveLength(2);
      const filled = [underMin.internalConstraints[0]!.id, overMax.internalConstraints[0]!.id];
      expect(filled).toEqual([expect.any(String), expect.any(String)]);
      expect(diags.map((d) => d.elementId)).toEqual(filled);
    });
  });
});
