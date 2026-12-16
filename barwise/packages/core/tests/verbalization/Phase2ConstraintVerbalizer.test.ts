/**
 * Tests for Phase 2 constraint verbalization.
 *
 * Phase 2 constraints produce more complex natural-language sentences:
 *   - Disjunctive mandatory: "Each X ... or ..."
 *   - Exclusion / exclusive-or: "... but not both"
 *   - Subset / equality: "If ... then ..."
 *   - Ring (irreflexive, asymmetric, etc.): "No X ... that same X"
 *   - Frequency: "at least N and at most M times"
 *
 * The "fallback paths" section tests defensive code that fires when
 * constraint role references cannot be resolved against the fact type --
 * important because LLM-generated constraints may have mismatched IDs.
 */
import { describe, expect, it } from "vitest";
import type { Constraint, ValueComparisonOperator } from "../../src/model/Constraint.js";
import type { FactType } from "../../src/model/FactType.js";
import { OrmModel } from "../../src/model/OrmModel.js";
import { ConstraintVerbalizer } from "../../src/verbalization/ConstraintVerbalizer.js";

const verbalizer = new ConstraintVerbalizer();

function buildBinaryModel(): { model: OrmModel; ft: FactType; } {
  const model = new OrmModel({ name: "Test" });
  const customer = model.addObjectType({
    name: "Customer",
    kind: "entity",
    referenceMode: "customer_id",
  });
  const order = model.addObjectType({ name: "Order", kind: "entity", referenceMode: "order_id" });
  const ft = model.addFactType({
    name: "Customer places Order",
    roles: [
      { id: "r1", name: "places", playerId: customer.id },
      { id: "r2", name: "is placed by", playerId: order.id },
    ],
    readings: ["{0} places {1}", "{1} is placed by {0}"],
    constraints: [],
  });
  return { model, ft };
}

/** A ternary fact type, for constraints spanning three roles. */
function buildTernaryModel(): { model: OrmModel; ft: FactType; } {
  const model = new OrmModel({ name: "Test" });
  const emp = model.addObjectType({ name: "Employee", kind: "entity", referenceMode: "emp_id" });
  const proj = model.addObjectType({ name: "Project", kind: "entity", referenceMode: "proj_id" });
  const dept = model.addObjectType({
    name: "Department",
    kind: "entity",
    referenceMode: "dept_id",
  });
  const ft = model.addFactType({
    name: "Employee works on Project in Department",
    roles: [
      { id: "r1", name: "works on", playerId: emp.id },
      { id: "r2", name: "has worker", playerId: proj.id },
      { id: "r3", name: "in", playerId: dept.id },
    ],
    readings: ["{0} works on {1} in {2}"],
    constraints: [],
  });
  return { model, ft };
}

/**
 * One subject (Person) playing a role in five fact types: two binaries
 * read from Person's side, a unary, a ternary read from Person's side,
 * and a binary whose only reading starts from the other player.
 */
function buildTransportModel() {
  const model = new OrmModel({ name: "Transport" });
  const person = model.addObjectType({
    name: "Person",
    kind: "entity",
    referenceMode: "person_id",
  });
  const car = model.addObjectType({ name: "Car", kind: "entity", referenceMode: "vin" });
  const bus = model.addObjectType({ name: "Bus", kind: "entity", referenceMode: "bus_nr" });
  const boat = model.addObjectType({ name: "Boat", kind: "entity", referenceMode: "hull_nr" });
  const proj = model.addObjectType({ name: "Project", kind: "entity", referenceMode: "proj_id" });
  const dept = model.addObjectType({
    name: "Department",
    kind: "entity",
    referenceMode: "dept_id",
  });
  const drives = model.addFactType({
    name: "Person drives Car",
    roles: [
      { id: "r-drives", name: "drives", playerId: person.id },
      { id: "r-driven", name: "is driven by", playerId: car.id },
    ],
    readings: ["{0} drives {1}", "{1} is driven by {0}"],
    constraints: [],
  });
  model.addFactType({
    name: "Person rides Bus",
    roles: [
      { id: "r-rides", name: "rides", playerId: person.id },
      { id: "r-ridden", name: "is ridden by", playerId: bus.id },
    ],
    readings: ["{0} rides {1}"],
    constraints: [],
  });
  model.addFactType({
    name: "Person walks",
    roles: [{ id: "r-walks", name: "walks", playerId: person.id }],
    readings: ["{0} walks"],
    constraints: [],
  });
  model.addFactType({
    name: "Person works on Project in Department",
    roles: [
      { id: "r-works", name: "works on", playerId: person.id },
      { id: "r-staffs", name: "is staffed by", playerId: proj.id },
      { id: "r-hosts", name: "hosts", playerId: dept.id },
    ],
    readings: ["{0} works on {1} in {2}"],
    constraints: [],
  });
  model.addFactType({
    name: "Boat is owned by Person",
    roles: [
      { id: "r-owned", name: "is owned by", playerId: boat.id },
      { id: "r-owns", name: "owns", playerId: person.id },
    ],
    readings: ["{0} is owned by {1}"],
    constraints: [],
  });
  return {
    model,
    drives,
    roles: {
      drives: "r-drives",
      rides: "r-rides",
      walks: "r-walks",
      works: "r-works",
      owns: "r-owns",
    },
    ids: { person: person.id, car: car.id, bus: bus.id },
  };
}

function buildSelfRefModel(): { model: OrmModel; ft: FactType; } {
  const model = new OrmModel({ name: "Test" });
  const person = model.addObjectType({
    name: "Person",
    kind: "entity",
    referenceMode: "person_id",
  });
  const ft = model.addFactType({
    name: "Person is parent of Person",
    roles: [
      { id: "r1", name: "is parent of", playerId: person.id },
      { id: "r2", name: "is child of", playerId: person.id },
    ],
    readings: ["{0} is parent of {1}"],
    constraints: [],
  });
  return { model, ft };
}

describe("Phase 2 constraint verbalization", () => {
  it("verbalizes disjunctive mandatory", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "disjunctive_mandatory", roleIds: ["r1", "r2"] };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("Each");
    expect(v.text).toContain("or");
    expect(v.category).toBe("constraint");
  });

  it("verbalizes exclusion", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "exclusion", roleIds: ["r1", "r2"] };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("No");
    expect(v.text).toContain("both");
    expect(v.text).toContain("and");
  });

  it("verbalizes exclusive-or", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "exclusive_or", roleIds: ["r1", "r2"] };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("Each");
    expect(v.text).toContain("either");
    expect(v.text).toContain("but not both");
  });

  it("verbalizes subset", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "subset", subsetRoleIds: ["r1"], supersetRoleIds: ["r2"] };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("If");
    expect(v.text).toContain("then");
  });

  it("verbalizes equality", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "equality", roleIds1: ["r1"], roleIds2: ["r2"] };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("if and only if");
  });

  // One subject, several arms: each arm names the player of the role
  // the subject does NOT play. Printing the constrained role's own
  // player gave "Each Person either drives some Person or rides some
  // Person", pinned in a golden until barwise-1003.
  describe("spanning arms name the other role's player (barwise-1003)", () => {
    it("verbalizes exclusive-or across two fact types", () => {
      const { model, drives, roles } = buildTransportModel();
      const c: Constraint = { type: "exclusive_or", roleIds: [roles.drives, roles.rides] };
      expect(verbalizer.verbalize(c, drives, model).text).toBe(
        "Each Person either drives some Car or rides some Bus but not both.",
      );
    });

    it("verbalizes disjunctive mandatory across three roles with a comma-separated middle item", () => {
      const { model, drives, roles } = buildTransportModel();
      const c: Constraint = {
        type: "disjunctive_mandatory",
        roleIds: [roles.drives, roles.rides, roles.walks],
      };
      expect(verbalizer.verbalize(c, drives, model).text).toBe(
        "Each Person drives some Car, rides some Bus or walks.",
      );
    });

    it("verbalizes exclusion across three roles with a comma-separated middle item", () => {
      const { model, drives, roles } = buildTransportModel();
      const c: Constraint = {
        type: "exclusion",
        roleIds: [roles.drives, roles.rides, roles.walks],
      };
      expect(verbalizer.verbalize(c, drives, model).text).toBe(
        "No Person both drives some Car, rides some Bus and walks.",
      );
    });

    it("verbalizes exclusive-or across three roles with a comma-separated middle item", () => {
      const { model, drives, roles } = buildTransportModel();
      const c: Constraint = {
        type: "exclusive_or",
        roleIds: [roles.drives, roles.rides, roles.walks],
      };
      expect(verbalizer.verbalize(c, drives, model).text).toBe(
        "Each Person either drives some Car, rides some Bus or walks but not both.",
      );
    });

    it("fills every other role of an n-ary reading that starts with the constrained role", () => {
      const { model, drives, roles } = buildTransportModel();
      const c: Constraint = { type: "exclusive_or", roleIds: [roles.drives, roles.works] };
      expect(verbalizer.verbalize(c, drives, model).text).toBe(
        "Each Person either drives some Car or works on some Project in some Department"
          + " but not both.",
      );
    });

    it("uses the role name and the other player when no reading starts with the role", () => {
      const { model, drives, roles } = buildTransportModel();
      const c: Constraint = { type: "exclusive_or", roleIds: [roles.drives, roles.owns] };
      expect(verbalizer.verbalize(c, drives, model).text).toBe(
        "Each Person either drives some Car or owns some Boat but not both.",
      );
    });

    // validateReadingTemplate accepts a placeholder with no space beside
    // it, so the arm supplies the space the reading left out rather than
    // rendering "drivessome Car" (Copilot review of PR #545).
    it("separates a placeholder the reading writes flush against its text", () => {
      const model = new OrmModel({ name: "Flush" });
      const person = model.addObjectType({ name: "Person", kind: "entity", referenceMode: "pid" });
      const proj = model.addObjectType({ name: "Project", kind: "entity", referenceMode: "prid" });
      const dept = model.addObjectType({
        name: "Department",
        kind: "entity",
        referenceMode: "did",
      });
      const ft = model.addFactType({
        name: "Person works on Project in Department",
        roles: [
          { id: "r-works", name: "works on", playerId: person.id },
          { id: "r-staffs", name: "is staffed by", playerId: proj.id },
          { id: "r-hosts", name: "hosts", playerId: dept.id },
        ],
        readings: ["{0} works on{1}in {2}"],
        constraints: [],
      });
      const c: Constraint = { type: "disjunctive_mandatory", roleIds: ["r-works"] };
      expect(verbalizer.verbalize(c, ft, model).text).toBe(
        "Each Person works on some Project in some Department.",
      );
    });

    it("refers each arm's object to that player's id", () => {
      const { model, drives, roles, ids } = buildTransportModel();
      const c: Constraint = { type: "exclusive_or", roleIds: [roles.drives, roles.rides] };
      const refs = verbalizer.verbalize(c, drives, model).segments
        .filter((s) => s.kind === "object_type_ref")
        .map((s) => [s.text, s.elementId]);
      expect(refs).toEqual([
        ["Person", ids.person],
        ["Car", ids.car],
        ["Bus", ids.bus],
      ]);
    });
  });

  it("verbalizes subset over multi-role sides, spacing roles after the first", () => {
    const { model, ft } = buildTernaryModel();
    const c: Constraint = {
      type: "subset",
      subsetRoleIds: ["r1", "r2"],
      supersetRoleIds: ["r2", "r3"],
    };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe("If Employee Project then Project Department.");
  });

  it("verbalizes equality over multi-role sides, spacing roles after the first", () => {
    const { model, ft } = buildTernaryModel();
    const c: Constraint = {
      type: "equality",
      roleIds1: ["r1", "r2"],
      roleIds2: ["r2", "r3"],
    };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe("Employee Project if and only if Project Department.");
  });

  it("verbalizes ring (irreflexive)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "irreflexive" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("No");
    expect(v.text).toContain("Person");
    expect(v.text).toContain("that same");
  });

  it("verbalizes ring (asymmetric)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "asymmetric" };
    const v = verbalizer.verbalize(c, ft, model);
    // The reading's verb comes first in its rest, so "does not" before it
    // read "does not is parent of" (barwise-gzk).
    expect(v.text).toBe(
      "If Person1 is parent of Person2 then it is impossible that Person2 is parent of Person1.",
    );
  });

  it("verbalizes ring (antisymmetric)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "antisymmetric" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "If Person1 is parent of Person2 and Person2 is parent of Person1"
        + " then Person1 is the same Person as Person2.",
    );
  });

  it("verbalizes ring (symmetric)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "symmetric" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "If Person1 is parent of Person2 then Person2 is parent of Person1.",
    );
  });

  it("verbalizes ring (transitive)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "transitive" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "If Person1 is parent of Person2 and Person2 is parent of Person3"
        + " then Person1 is parent of Person3.",
    );
  });

  it("verbalizes ring (intransitive)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "intransitive" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "If Person1 is parent of Person2 and Person2 is parent of Person3"
        + " then it is impossible that Person1 is parent of Person3.",
    );
  });

  it("verbalizes ring (acyclic)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "acyclic" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "No Person is parent of that same Person, directly or through a chain of such relationships.",
    );
  });

  it("verbalizes ring (purely_reflexive)", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = {
      type: "ring",
      roleId1: "r1",
      roleId2: "r2",
      ringType: "purely_reflexive",
    };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "If Person1 is parent of Person2 then Person1 is the same Person as Person2.",
    );
  });

  it("says a ring constraint is malformed for a non-local role", () => {
    const { model, ft } = buildSelfRefModel();
    const c: Constraint = {
      type: "ring",
      roleId1: "bogus",
      roleId2: "r2",
      ringType: "irreflexive",
    };
    const v = verbalizer.verbalize(c, ft, model);
    // Was "No bogus is parent of that same bogus." -- a well-formed
    // English sentence asserting a rule about a type that does not
    // exist, which is the shape of output worth removing.
    expect(v.text).toBe(
      'Malformed: the ring constraint on Person is parent of Person names role "bogus", '
        + "which is not among its roles.",
    );
  });

  it("verbalizes a ring constraint on a non-binary fact type with a generic '...' predicate", () => {
    const { model, ft } = buildTernaryModel();
    const c: Constraint = { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "irreflexive" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe("No Employee ... that same Employee.");
  });

  it("verbalizes frequency with range", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 2, max: 5 };
    const v = verbalizer.verbalize(c, ft, model);
    // Conditional on playing the role, and counted without a plural the
    // model does not hold (binary-constraint-sentences.spec.md, barwise-zx2).
    expect(v.text).toBe(
      "Each Customer that places some Order places at least 2 and at most 5 instances of Order.",
    );
  });

  it("verbalizes frequency naming the role at index 1 as the subject", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "frequency", roleIds: ["r2"], min: 1, max: 1 };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "Each Order that is placed by some Customer is placed by exactly 1 instance of Customer.",
    );
  });

  it("verbalizes frequency on a role no reading opens with, from the reading as written", () => {
    // Only "{0} places {1}"; the frequency is on Order's role. Sliced, the
    // reading read backwards ("Each Order places ... Customer", barwise-zx2).
    const model = new OrmModel({ name: "Test" });
    const customer = model.addObjectType({
      name: "Customer",
      kind: "entity",
      referenceMode: "c_id",
    });
    const order = model.addObjectType({ name: "Order", kind: "entity", referenceMode: "o_id" });
    const ft = model.addFactType({
      name: "Customer places Order",
      roles: [
        { id: "r1", name: "places", playerId: customer.id },
        { id: "r2", name: "is placed by", playerId: order.id },
      ],
      readings: ["{0} places {1}"],
      constraints: [{ type: "frequency", roleIds: ["r2"], min: 2, max: 2 }],
    });
    expect(verbalizer.verbalizeAll(ft.id, model)[0]!.text).toBe(
      "For each Order, if some Customer places that Order, then that holds for exactly 2 instances of Customer.",
    );
  });

  it("numbers a ring's players in the reverse frequency sentence", () => {
    const model = new OrmModel({ name: "Test" });
    const person = model.addObjectType({ name: "Person", kind: "entity", referenceMode: "p_id" });
    const ft = model.addFactType({
      name: "Person reports to Person",
      roles: [
        { id: "r1", name: "reports to", playerId: person.id },
        { id: "r2", name: "manages", playerId: person.id },
      ],
      readings: ["{0} reports to {1}"],
      constraints: [{ type: "frequency", roleIds: ["r2"], min: 1, max: 9 }],
    });
    expect(verbalizer.verbalizeAll(ft.id, model)[0]!.text).toBe(
      "For each Person2, if some Person1 reports to that Person2, then that holds for at least 1 and at most 9 instances of Person1.",
    );
  });

  it("verbalizes frequency falling back to the role name when the player type is not in the model", () => {
    const model = new OrmModel({ name: "Test" });
    const customer = model.addObjectType({
      name: "Customer",
      kind: "entity",
      referenceMode: "customer_id",
    });
    const ft = model.addFactType(
      {
        name: "Customer places Order",
        roles: [
          { id: "r1", name: "places", playerId: customer.id },
          { id: "r2", name: "is placed by", playerId: "missing-order-type" },
        ],
        readings: ["{0} places {1}", "{1} is placed by {0}"],
        constraints: [
          { type: "frequency", roleIds: ["r1"], min: 1, max: 2 },
        ],
      },
      { skipPlayerValidation: true },
    );

    const v = verbalizer.verbalizeAll(ft.id, model);
    expect(v[0]!.text).toContain("is placed by");
    expect(v[0]!.text).toContain("at least 1 and at most 2");
  });

  it("verbalizes frequency falling back to the subject role's name when its player type is missing", () => {
    const model = new OrmModel({ name: "Test" });
    const order = model.addObjectType({ name: "Order", kind: "entity", referenceMode: "order_id" });
    const ft = model.addFactType(
      {
        name: "Customer places Order",
        roles: [
          { id: "r1", name: "places", playerId: "missing-customer-type" },
          { id: "r2", name: "is placed by", playerId: order.id },
        ],
        readings: ["{0} places {1}", "{1} is placed by {0}"],
        constraints: [
          { type: "frequency", roleIds: ["r1"], min: 1, max: 2 },
        ],
      },
      { skipPlayerValidation: true },
    );

    const v = verbalizer.verbalizeAll(ft.id, model);
    expect(v[0]!.text).toContain("places");
    expect(v[0]!.text).toContain("Order");
  });

  it("verbalizes frequency unbounded", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 3, max: "unbounded" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "Each Customer that places some Order places at least 3 instances of Order.",
    );
  });

  it("agrees the counted noun with a last number of 1", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 1, max: "unbounded" };
    expect(verbalizer.verbalize(c, ft, model).text).toBe(
      "Each Customer that places some Order places at least 1 instance of Order.",
    );
  });

  it("verbalizes frequency with exact count", () => {
    const { model, ft } = buildBinaryModel();
    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 3, max: 3 };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe(
      "Each Customer that places some Order places exactly 3 instances of Order.",
    );
  });

  it("verbalizes frequency on a non-binary fact type", () => {
    const model = new OrmModel({ name: "Test" });
    const emp = model.addObjectType({ name: "Employee", kind: "entity", referenceMode: "emp_id" });
    const proj = model.addObjectType({ name: "Project", kind: "entity", referenceMode: "proj_id" });
    const dept = model.addObjectType({
      name: "Department",
      kind: "entity",
      referenceMode: "dept_id",
    });
    const ft = model.addFactType({
      name: "Employee works on Project in Department",
      roles: [
        { id: "r1", name: "works on", playerId: emp.id },
        { id: "r2", name: "has worker", playerId: proj.id },
        { id: "r3", name: "in", playerId: dept.id },
      ],
      readings: ["{0} works on {1} in {2}"],
    });

    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 2, max: 5 };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("at least 2 and at most 5 times");
    expect(v.text).toContain("Employee");
  });

  it("verbalizes a multi-role (role-sequence) frequency as a combination", () => {
    const model = new OrmModel({ name: "Test" });
    const room = model.addObjectType({ name: "Room", kind: "entity", referenceMode: "room_id" });
    const slot = model.addObjectType({
      name: "TimeSlot",
      kind: "entity",
      referenceMode: "slot_id",
    });
    const ft = model.addFactType({
      name: "Room is booked for TimeSlot",
      roles: [
        { id: "r1", name: "is booked for", playerId: room.id },
        { id: "r2", name: "books", playerId: slot.id },
      ],
      readings: ["{0} is booked for {1}"],
    });

    const c: Constraint = { type: "frequency", roleIds: ["r1", "r2"], min: 1, max: 1 };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toBe("Each combination of Room, TimeSlot occurs exactly 1 time.");
  });

  it("verbalizes frequency unbounded on a non-binary fact type", () => {
    const model = new OrmModel({ name: "Test" });
    const a = model.addObjectType({ name: "A", kind: "entity", referenceMode: "a_id" });
    const b = model.addObjectType({ name: "B", kind: "entity", referenceMode: "b_id" });
    const c_ot = model.addObjectType({ name: "C", kind: "entity", referenceMode: "c_id" });
    const ft = model.addFactType({
      name: "A relates B and C",
      roles: [
        { id: "r1", name: "relates", playerId: a.id },
        { id: "r2", name: "is related", playerId: b.id },
        { id: "r3", name: "with", playerId: c_ot.id },
      ],
      readings: ["{0} relates {1} with {2}"],
    });

    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 1, max: "unbounded" };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("at least 1 times");
  });

  it("verbalizes frequency exact on a non-binary fact type", () => {
    const model = new OrmModel({ name: "Test" });
    const a = model.addObjectType({ name: "A", kind: "entity", referenceMode: "a_id" });
    const b = model.addObjectType({ name: "B", kind: "entity", referenceMode: "b_id" });
    const c_ot = model.addObjectType({ name: "C", kind: "entity", referenceMode: "c_id" });
    const ft = model.addFactType({
      name: "A relates B and C",
      roles: [
        { id: "r1", name: "relates", playerId: a.id },
        { id: "r2", name: "is related", playerId: b.id },
        { id: "r3", name: "with", playerId: c_ot.id },
      ],
      readings: ["{0} relates {1} with {2}"],
    });

    const c: Constraint = { type: "frequency", roleIds: ["r1"], min: 2, max: 2 };
    const v = verbalizer.verbalize(c, ft, model);
    expect(v.text).toContain("exactly 2 times");
  });

  describe("fallback paths", () => {
    it("resolveCommonPlayer returns fallback for invalid role ids", () => {
      const { model, ft } = buildBinaryModel();
      // Disjunctive mandatory referencing nonexistent role ids.
      const c: Constraint = { type: "disjunctive_mandatory", roleIds: ["bogus1", "bogus2"] };
      const v = verbalizer.verbalize(c, ft, model);
      // Should fall through to the default "Object" name.
      expect(v.text).toContain("Object");
    });

    /**
     * The local-role kinds no longer phrase a sentence around an id they
     * could not resolve. Each of the four below used to assert that they
     * did -- "Each combination of bogus, Project occurs exactly 1 time." --
     * which is a test pinning a limitation as behaviour. The exclusion case
     * above keeps its fallback and must: exclusion spans fact types on
     * purpose, so a non-local role there is not a defect (barwise-979).
     */
    it("exclusion falls back to the raw role id when a role does not resolve", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = { type: "exclusion", roleIds: ["bogus", "r1"] };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe("No Customer both bogus some bogus and places some Order.");
    });

    it("subset falls back to the role name, then the raw id, for an unresolved role", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = {
        type: "subset",
        subsetRoleIds: ["r1"],
        supersetRoleIds: ["bogus"],
      };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe("If Customer then bogus.");
    });

    it("subset falls back for an unresolved role on the subset (antecedent) side", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = {
        type: "subset",
        subsetRoleIds: ["bogus"],
        supersetRoleIds: ["r1"],
      };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe("If bogus then Customer.");
    });

    it("equality falls back to the role name, then the raw id, for an unresolved role", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = {
        type: "equality",
        roleIds1: ["bogus"],
        roleIds2: ["r2"],
      };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe("bogus if and only if Order.");
    });

    it("equality falls back for an unresolved role on the second side", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = {
        type: "equality",
        roleIds1: ["r1"],
        roleIds2: ["bogus"],
      };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe("Customer if and only if bogus.");
    });

    it("says a single-role frequency constraint is malformed for a non-local role", () => {
      const { model, ft } = buildTernaryModel();
      const c: Constraint = { type: "frequency", roleIds: ["bogus"], min: 1, max: 3 };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe(
        "Malformed: the frequency constraint on Employee works on Project in Department "
          + 'names role "bogus", which is not among its roles.',
      );
      // The quantifier is gone with the sentence: there is no fact to
      // quantify until the constraint names a role of this fact type.
      expect(v.text).not.toContain("at least 1 and at most 3 times");
    });

    it("multi-role frequency renders an unbounded quantifier", () => {
      const { model, ft } = buildTernaryModel();
      const c: Constraint = { type: "frequency", roleIds: ["r1", "r2"], min: 2, max: "unbounded" };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe("Each combination of Employee, Project occurs at least 2 times.");
    });

    it("multi-role frequency renders a min/max range quantifier", () => {
      const { model, ft } = buildTernaryModel();
      const c: Constraint = { type: "frequency", roleIds: ["r1", "r2"], min: 1, max: 3 };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe(
        "Each combination of Employee, Project occurs at least 1 and at most 3 times.",
      );
    });

    it("says a multi-role frequency constraint is malformed for a non-local role", () => {
      const { model, ft } = buildTernaryModel();
      const c: Constraint = { type: "frequency", roleIds: ["bogus", "r2"], min: 1, max: 1 };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe(
        "Malformed: the frequency constraint on Employee works on Project in Department "
          + 'names role "bogus", which is not among its roles.',
      );
    });

    it("says a cardinality constraint is malformed for a non-local role", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = { type: "cardinality", roleId: "bogus", min: 1, max: 5 };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe(
        'Malformed: the cardinality constraint on Customer places Order names role "bogus", '
          + "which is not among its roles.",
      );
    });

    it("names every non-local role a value comparison constraint gets wrong", () => {
      const { model, ft } = buildBinaryModel();
      const c: Constraint = {
        type: "value_comparison",
        roleId1: "bogus1",
        roleId2: "bogus2",
        operator: "!=" as ValueComparisonOperator,
      };
      const v = verbalizer.verbalize(c, ft, model);
      // Both ids, and the plural agreeing with them -- reporting only
      // the first would send a reader back for a second round.
      expect(v.text).toBe(
        "Malformed: the value comparison constraint on Customer places Order names roles "
          + '"bogus1", "bogus2", which are not among its roles.',
      );
    });

    it("cardinalityQuantifier: unbounded, exact, and non-zero-min range", () => {
      const { model, ft } = buildBinaryModel();
      const unbounded = verbalizer.verbalize(
        { type: "cardinality", roleId: "r1", min: 5, max: "unbounded" },
        ft,
        model,
      );
      expect(unbounded.text).toContain("at least 5");

      const exact = verbalizer.verbalize(
        { type: "cardinality", roleId: "r1", min: 3, max: 3 },
        ft,
        model,
      );
      expect(exact.text).toContain("exactly 3");

      const range = verbalizer.verbalize(
        { type: "cardinality", roleId: "r1", min: 2, max: 8 },
        ft,
        model,
      );
      expect(range.text).toContain("at least 2 and at most 8");
    });

    it("unaryPredicate falls back to the reading text with placeholders stripped", () => {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      const ft = model.addFactType({
        name: "Promotion is active",
        // No text follows the {0} placeholder, so unaryPredicate falls
        // through to stripping placeholders from the whole template.
        roles: [{ name: "is active", playerId: promo.id, id: "p1" }],
        readings: ["Currently active: {0}"],
        constraints: [{ type: "cardinality", roleId: "p1", min: 1, max: 1 }],
      });

      const v = verbalizer.verbalizeAll(ft.id, model);
      expect(v[0]!.text).toContain("'Currently active:' role");
    });

    it("unaryPredicate falls back to the fact type name when the reading is only a placeholder", () => {
      const model = new OrmModel({ name: "Test" });
      const promo = model.addObjectType({
        name: "Promotion",
        kind: "entity",
        referenceMode: "promo_id",
      });
      const ft = model.addFactType({
        name: "Promotion is active",
        roles: [{ name: "is active", playerId: promo.id, id: "p1" }],
        readings: ["{0}"],
        constraints: [{ type: "cardinality", roleId: "p1", min: 1, max: 1 }],
      });

      const v = verbalizer.verbalizeAll(ft.id, model);
      expect(v[0]!.text).toContain("'Promotion is active' role");
    });

    it("the ring reading falls back to placeholder order when no reading names the subject first", () => {
      // Build a fact type where the reading template has {1} before {0}.
      const model = new OrmModel({ name: "Test" });
      const a = model.addObjectType({ name: "Alpha", kind: "entity", referenceMode: "a_id" });
      const ft = model.addFactType({
        name: "Alpha is linked from Alpha",
        roles: [
          { id: "r1", name: "role1", playerId: a.id },
          { id: "r2", name: "role2", playerId: a.id },
        ],
        // Only an inverse reading (object before subject).
        readings: ["{1} is linked from {0}"],
        constraints: [
          { type: "ring", roleId1: "r1", roleId2: "r2", ringType: "irreflexive" },
        ],
      });

      // With subjectIdx=0 and objectIdx=1 and only {1} before {0}, no reading
      // names the subject first, and ringReading takes the first reading by
      // placeholder position.
      const v = verbalizer.verbalizeAll(ft.id, model);
      expect(v.map((x) => x.text)).toEqual(["No Alpha is linked from that same Alpha."]);
    });
  });

  describe("join constraints", () => {
    function buildPersonCountry(): { model: OrmModel; ft: FactType; } {
      const model = new OrmModel({ name: "Test" });
      const person = model.addObjectType({
        id: "ot-person",
        name: "Person",
        kind: "entity",
        referenceMode: "person_id",
      });
      const country = model.addObjectType({
        name: "Country",
        kind: "entity",
        referenceMode: "country_code",
      });
      model.addFactType({
        name: "Person was born in Country",
        roles: [
          { name: "was born in", playerId: person.id, id: "pb-person" },
          { name: "is birthplace of", playerId: country.id, id: "pb-country" },
        ],
        readings: ["{0} was born in {1}"],
      });
      const ft = model.addFactType({
        name: "Person is citizen of Country",
        roles: [
          { name: "is citizen of", playerId: person.id, id: "pc-person" },
          { name: "has citizen", playerId: country.id, id: "pc-country" },
        ],
        readings: ["{0} is citizen of {1}"],
      });
      return { model, ft };
    }

    const bornIn = {
      path: { root: "ot-person", steps: [{ entry: "pb-person", exit: "pb-country" }] },
      projection: [0, 1],
    };
    const citizenOf = {
      path: { root: "ot-person", steps: [{ entry: "pc-person", exit: "pc-country" }] },
      projection: [0, 1],
    };

    it("verbalizes join_equality as a same-tuple statement", () => {
      const { model, ft } = buildPersonCountry();
      const c: Constraint = { type: "join_equality", operands: [bornIn, citizenOf] };
      const v = verbalizer.verbalize(c, ft, model);
      expect(v.text).toBe(
        'For each Person, "Person was born in Country" and '
          + '"Person is citizen of Country" project the same [Person, Country].',
      );
    });

    it("verbalizes join_subset and join_exclusion recognizably", () => {
      const { model, ft } = buildPersonCountry();
      const sub = verbalizer.verbalize(
        { type: "join_subset", subset: bornIn, superset: citizenOf },
        ft,
        model,
      );
      expect(sub.text).toContain("For each Person");
      expect(sub.text).toContain("[Person, Country]");
      expect(sub.text).toContain("is among those from");

      const exc = verbalizer.verbalize(
        { type: "join_exclusion", operands: [bornIn, citizenOf] },
        ft,
        model,
      );
      expect(exc.text).toContain("share no [Person, Country]");
    });

    it("falls back to '...' in the path chain when a hop's role does not resolve to a fact type", () => {
      const { model, ft } = buildPersonCountry();
      const danglingHop = {
        path: { root: "ot-person", steps: [{ entry: "bogus-entry", exit: "bogus-exit" }] },
        projection: [0, 1],
      };
      const v = verbalizer.verbalize(
        { type: "join_subset", subset: danglingHop, superset: citizenOf },
        ft,
        model,
      );
      // The dangling hop's chain renders as "...", and its projected tuple
      // falls back to the root type at every unresolved node.
      expect(v.text).toContain('from "..."');
      expect(v.text).toContain("[Person, Person]");
    });

    it("falls back to the raw type id when a path's root does not resolve, for a root-only path", () => {
      const { model, ft } = buildPersonCountry();
      const rootOnly = {
        path: { root: "bogus-root", steps: [] },
        projection: [0],
      };
      const v = verbalizer.verbalize(
        { type: "join_equality", operands: [rootOnly, citizenOf] },
        ft,
        model,
      );
      // No hops: the chain is just the (unresolved) root type id, and the
      // tuple projects that same fallback id.
      expect(v.text).toContain('"bogus-root"');
      expect(v.text).toContain("[bogus-root]");
    });

    it("falls back to the path root when a projection index has no corresponding step", () => {
      const { model, ft } = buildPersonCountry();
      const outOfRange = {
        path: bornIn.path,
        // Index 5 has no step 4 -- pathNodeTypeId should fall back to root.
        projection: [0, 5],
      };
      const v = verbalizer.verbalize(
        { type: "join_equality", operands: [outOfRange, citizenOf] },
        ft,
        model,
      );
      expect(v.text).toContain("[Person, Person]");
    });

    it("falls back to a generic 'object' subject for join_equality/join_exclusion with no operands", () => {
      const { model, ft } = buildPersonCountry();
      const equality = verbalizer.verbalize(
        { type: "join_equality", operands: [] },
        ft,
        model,
      );
      expect(equality.text).toContain("For each object");
      expect(equality.text).toContain("project the same [tuple]");

      const exclusion = verbalizer.verbalize(
        { type: "join_exclusion", operands: [] },
        ft,
        model,
      );
      expect(exclusion.text).toContain("For each object");
      expect(exclusion.text).toContain("share no [tuple]");
    });

    describe("a path that reaches one object type at two nodes (barwise-yz8)", () => {
      function buildKnowsDrives(): { model: OrmModel; ft: FactType; } {
        const model = new OrmModel({ name: "Test" });
        const person = model.addObjectType({
          id: "ot-person",
          name: "Person",
          kind: "entity",
          referenceMode: "person_id",
        });
        const car = model.addObjectType({ name: "Car", kind: "entity", referenceMode: "vin" });
        const ft = model.addFactType({
          name: "Person knows Person",
          roles: [
            { name: "knows", playerId: person.id, id: "k0" },
            { name: "is known by", playerId: person.id, id: "k1" },
          ],
          readings: ["{0} knows {1}"],
        });
        model.addFactType({
          name: "Person drives Car",
          roles: [
            { name: "drives", playerId: person.id, id: "d0" },
            { name: "is driven by", playerId: car.id, id: "d1" },
          ],
          readings: ["{0} drives {1}"],
        });
        return { model, ft };
      }
      const hop = (entry: string, exit: string) => ({
        path: { root: "ot-person", steps: [{ entry, exit }] },
        projection: [0, 1],
      });

      it("says which way a hop over a ring fact type runs, so a converse is not a tautology", () => {
        const { model, ft } = buildKnowsDrives();
        const v = verbalizer.verbalize(
          { type: "join_subset", subset: hop("k0", "k1"), superset: hop("k1", "k0") },
          ft,
          model,
        );
        expect(v.text).toBe(
          'For each Person, the [Person1, Person2] from "Person1 knows Person2" is among '
            + 'those from "Person2 knows Person1".',
        );
      });

      it("numbers the nodes of a longer path that returns to its root's type", () => {
        const { model, ft } = buildKnowsDrives();
        const sharesACar = {
          path: {
            root: "ot-person",
            steps: [{ entry: "d0", exit: "d1" }, { entry: "d1", exit: "d0" }],
          },
          projection: [0, 2],
        };
        const v = verbalizer.verbalize(
          { type: "join_exclusion", operands: [sharesACar, hop("k0", "k1")] },
          ft,
          model,
        );
        expect(v.text).toBe(
          'For each Person, "Person1 drives Car; then Person2 drives Car" and '
            + '"Person1 knows Person2" share no [Person1, Person2].',
        );
      });

      it("leaves the join ring sentence's chain unnumbered, since it numbers the ends itself", () => {
        const { model, ft } = buildKnowsDrives();
        const v = verbalizer.verbalize(
          { type: "join_ring", operand: hop("k0", "k1"), ringType: "irreflexive" },
          ft,
          model,
        );
        expect(v.text).toBe('No Person is related to that same Person by "Person knows Person".');
      });
    });
  });
});
