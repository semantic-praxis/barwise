/**
 * Unit tests for the constraint routing module (sql-dialect-capability
 * spec, WS2): spill classification, ConstraintSpec pseudocode for every
 * constraint type, and CHECK predicate rendering. All pure -- no python,
 * no filesystem.
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  routeConstraints,
  unreportedConstraintSpecs,
} from "../../src/mapping/constraintRouting.js";
import { DIALECT_PROFILES, resolveDialectProfile } from "../../src/mapping/dialectCapabilities.js";
import { RelationalMapper } from "../../src/mapping/RelationalMapper.js";
import { type Constraint, isInternalConstraint } from "../../src/model/Constraint.js";
import { OrmModel } from "../../src/model/OrmModel.js";
import { ModelBuilder, roleId } from "../helpers/ModelBuilder.js";

const postgres = resolveDialectProfile("postgres");

describe("dialect capability profiles", () => {
  it("covers every dialect the SQL cascade knows", () => {
    expect(Object.keys(DIALECT_PROFILES).sort()).toEqual([
      "ansi",
      "bigquery",
      "databricks",
      "mysql",
      "postgres",
      "redshift",
      "snowflake",
    ]);
  });
});

/** Person manages Person plus a Person has Score value fact type. */
function baseModel(): OrmModel {
  return new ModelBuilder("Test")
    .withEntityType("Person", { referenceMode: "person_id" })
    .withEntityType("Project", { referenceMode: "project_id" })
    .withValueType("Score", { dataType: { name: "integer" } })
    .withBinaryFactType("Person manages Person", {
      role1: { player: "Person", name: "manages" },
      role2: { player: "Person", name: "is managed by" },
      uniqueness: "role2",
    })
    .withBinaryFactType("Person has Score", {
      role1: { player: "Person", name: "has" },
      role2: { player: "Score", name: "is of" },
      uniqueness: "role1",
    })
    .withBinaryFactType("Person leads Project", {
      role1: { player: "Person", name: "leads" },
      role2: { player: "Project", name: "is led by" },
      uniqueness: "role2",
    })
    .build();
}

/** Add `constraint` to `factName`, or to the model when it spans fact types. */
function routeWith(model: OrmModel, factName: string, constraint: Constraint) {
  if (isInternalConstraint(constraint)) {
    model.getFactTypeByName(factName)!.addConstraint(constraint);
  } else model.addConstraint(constraint);
  const schema = new RelationalMapper().map(model);
  return routeConstraints(model, schema, postgres, "postgres");
}

function spilledPseudocode(model: OrmModel, factName: string, constraint: Constraint): string {
  const routing = routeWith(model, factName, constraint);
  expect(routing.spilled.length).toBeGreaterThan(0);
  return routing.spilled[0]!.spec.pseudocode;
}

const manages = "Person manages Person";
const mRole1 = roleId(manages, 1);
const mRole2 = roleId(manages, 2);

describe("constraint pseudocode generation", () => {
  it.each(
    [
      ["irreflexive", `not ${manages}(x, x)`],
      ["asymmetric", "implies not"],
      ["antisymmetric", "x != y"],
      ["intransitive", "implies not"],
      ["acyclic", "no cycle"],
      ["symmetric", `implies ${manages}(y, x)`],
      ["transitive", `implies ${manages}(x, z)`],
      ["purely_reflexive", "implies x = y"],
    ] as const,
  )("renders %s ring constraints", (ringType, expected) => {
    const pseudocode = spilledPseudocode(baseModel(), manages, {
      type: "ring",
      roleId1: mRole1,
      roleId2: mRole2,
      ringType,
    });
    expect(pseudocode).toContain(expected);
  });

  it("renders frequency constraints with bounded and unbounded maxima", () => {
    expect(spilledPseudocode(baseModel(), manages, {
      type: "frequency",
      roleIds: [mRole1],
      min: 2,
      max: 5,
    })).toContain("between 2 and 5");

    expect(spilledPseudocode(baseModel(), manages, {
      type: "frequency",
      roleIds: [mRole1],
      min: 1,
      max: "unbounded",
    })).toContain("between 1 and unbounded");
  });

  it("renders cardinality constraints", () => {
    const pseudocode = spilledPseudocode(baseModel(), manages, {
      type: "cardinality",
      roleId: mRole1,
      min: 0,
      max: 10,
    });
    expect(pseudocode).toContain("between 0 and 10");
    expect(pseudocode).toContain("Person.manages");
  });

  it("renders exclusion, exclusive-or, and disjunctive-mandatory role lists", () => {
    const model = baseModel();
    const leads1 = roleId("Person leads Project", 1);

    expect(spilledPseudocode(model, manages, {
      type: "exclusion",
      roleIds: [mRole1, leads1],
    })).toContain("no instance plays more than one of");

    expect(spilledPseudocode(baseModel(), manages, {
      type: "exclusive_or",
      roleIds: [mRole1, leads1],
    })).toContain("exactly one of");

    expect(spilledPseudocode(baseModel(), manages, {
      type: "disjunctive_mandatory",
      roleIds: [mRole1, leads1],
    })).toContain("at least one of");
  });

  it("renders subset and equality population comparisons", () => {
    const leads1 = roleId("Person leads Project", 1);

    expect(spilledPseudocode(baseModel(), manages, {
      type: "subset",
      subsetRoleIds: [mRole1],
      supersetRoleIds: [leads1],
    })).toContain("is a subset of");

    expect(spilledPseudocode(baseModel(), manages, {
      type: "equality",
      roleIds1: [mRole1],
      roleIds2: [leads1],
    })).toContain("equals");
  });

  it("renders join-path constraints", () => {
    const operand = { path: { root: "x", steps: [] }, projection: [0] };

    expect(spilledPseudocode(baseModel(), manages, {
      type: "join_subset",
      subset: operand,
      superset: operand,
    })).toContain("contained in the superset");

    expect(spilledPseudocode(baseModel(), manages, {
      type: "join_equality",
      operands: [operand, operand],
    })).toContain("identical");

    expect(spilledPseudocode(baseModel(), manages, {
      type: "join_exclusion",
      operands: [operand, operand],
    })).toContain("more than one join-path operand");
  });

  it("labels unknown roles by id instead of throwing", () => {
    const pseudocode = spilledPseudocode(baseModel(), manages, {
      type: "exclusion",
      roleIds: ["missing-role-id", mRole1],
    });
    expect(pseudocode).toContain("missing-role-id");
  });
});

describe("spill classification", () => {
  it("spills a value comparison whose roles map to different tables", () => {
    const model = baseModel();
    const routing = routeWith(model, "Person leads Project", {
      type: "value_comparison",
      roleId1: roleId("Person leads Project", 1),
      roleId2: roleId("Person leads Project", 2),
      operator: "<",
    });

    expect(routing.spilled).toHaveLength(1);
    expect(routing.spilled[0]!.reason).toContain("different tables");
    expect(routing.spilled[0]!.spec.pseudocode).toContain("<");
  });

  it("routes a value comparison within one table as a CHECK clause", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Period", { referenceMode: "period_id" })
      .withValueType("StartDay", { dataType: { name: "integer" } })
      .withValueType("EndDay", { dataType: { name: "integer" } })
      .withBinaryFactType("Period has StartDay", {
        role1: { player: "Period", name: "starts" },
        role2: { player: "StartDay", name: "is start of" },
        uniqueness: "role1",
      })
      .withBinaryFactType("Period has EndDay", {
        role1: { player: "Period", name: "ends" },
        role2: { player: "EndDay", name: "is end of" },
        uniqueness: "role1",
      })
      .build();

    const routing = routeWith(model, "Period has StartDay", {
      type: "value_comparison",
      roleId1: roleId("Period has StartDay", 2),
      roleId2: roleId("Period has EndDay", 2),
      operator: "<=",
    });

    expect(routing.spilled).toHaveLength(0);
    const check = routing.clauses.find((c) => c.sql.includes("<="));
    expect(check).toBeDefined();
    expect(check!.sql).toBe("CHECK (start_day <= end_day)");
  });

  it("does not route a uniqueness the primary key already realizes", () => {
    // Since barwise-967 the preferred identifying binary IS the entity's
    // primary key, so routing its value-side uniqueness would emit
    // `UNIQUE (badge_number)` beside `PRIMARY KEY (badge_number)` -- a
    // clause the key already enforces. The doc on
    // valueColumnForUniqueness always claimed the mapping realizes
    // everything else; this is the case that made the claim false.
    //
    // The value-side constraint is added by hand and named as Guard's
    // preferred identifier: with no stored reference the model has no
    // preferred identifier, nothing is skipped, and this test passes with
    // the guard removed. Found by watching the mutation NOT fail.
    const model = new ModelBuilder("Test")
      .withEntityType("Guard", { referenceMode: "badge_number" })
      .withValueType("BadgeNumber", { dataType: { name: "text", length: 10 } })
      .withBinaryFactType("Guard has BadgeNumber", {
        role1: { player: "Guard", name: "has" },
        role2: { player: "BadgeNumber", name: "is of" },
        uniqueness: "role1",
        mandatory: "role1",
      })
      .build();

    const factType = model.getFactTypeByName("Guard has BadgeNumber")!;
    factType.addConstraint({
      id: "c-badge",
      type: "internal_uniqueness",
      roleIds: [factType.roles[1]!.id],
    });
    model.setPreferredIdentifier(model.getObjectTypeByName("Guard")!.id, "c-badge");

    const schema = new RelationalMapper().map(model);
    const guard = schema.tables.find((t) => t.name === "guard")!;
    expect(guard.primaryKey.columnNames).toEqual(["badge_number"]);
    expect(guard.columns.map((c) => c.name)).toEqual(["badge_number"]);

    const routing = routeConstraints(model, schema, postgres, "postgres");
    expect(routing.clauses.filter((c) => c.tableName === "guard")).toEqual([]);
    expect(routing.spilled.filter((sp) => sp.tableName === "guard")).toEqual([]);
  });

  it("spills an external uniqueness whose roles span tables", () => {
    const model = baseModel();
    const routing = routeWith(model, "Person has Score", {
      type: "external_uniqueness",
      roleIds: [roleId("Person has Score", 1), roleId("Person leads Project", 2)],
    });

    expect(routing.spilled).toHaveLength(1);
    expect(routing.spilled[0]!.reason).toContain("more than one table");
    expect(routing.spilled[0]!.spec.pseudocode).toContain("unique across the population");
  });

  it("spills a value constraint whose role maps to no column", () => {
    // A value constraint on a role of an entity-entity fact type has no
    // value column to attach a CHECK to.
    const model = baseModel();
    const routing = routeWith(model, "Person leads Project", {
      type: "value_constraint",
      roleId: roleId("Person leads Project", 1),
      values: ["x"],
    });

    expect(routing.spilled).toHaveLength(1);
    expect(routing.spilled[0]!.reason).toContain("no single column");
  });

  it("provides a counterexample-backed example where one exists", () => {
    const model = baseModel();
    const routing = routeWith(model, manages, {
      type: "ring",
      roleId1: mRole1,
      roleId2: mRole2,
      ringType: "irreflexive",
    });

    expect(routing.spilled[0]!.spec.example).toContain("Forbidden:");
  });
});

describe("CHECK predicate rendering", () => {
  function checkFor(valueConstraint: { values: string[]; ranges?: object[]; }): string {
    const model = new ModelBuilder("Test")
      .withEntityType("Thing", { referenceMode: "thing_id" })
      .withValueType("Amount", {
        dataType: { name: "integer" },
        valueConstraint: valueConstraint as never,
      })
      .withBinaryFactType("Thing has Amount", {
        role1: { player: "Thing", name: "has" },
        role2: { player: "Amount", name: "is of" },
        uniqueness: "role1",
      })
      .build();
    const schema = new RelationalMapper().map(model);
    const routing = routeConstraints(model, schema, postgres, "postgres");
    expect(routing.clauses).toHaveLength(1);
    return routing.clauses[0]!.sql;
  }

  it("renders exclusive bounds", () => {
    expect(checkFor({ values: [], ranges: [{ min: "0", minInclusive: false }] }))
      .toBe("CHECK (amount > 0)");
  });

  it("renders open-below ranges", () => {
    expect(checkFor({ values: [], ranges: [{ max: "100", maxInclusive: false }] }))
      .toBe("CHECK (amount < 100)");
  });

  it("combines values and ranges as alternatives", () => {
    expect(checkFor({ values: ["-1"], ranges: [{ min: "0", max: "9" }] }))
      .toBe("CHECK (amount IN (-1) OR (amount >= 0 AND amount <= 9))");
  });

  it("escapes embedded quotes in string literals", () => {
    expect(checkFor({ values: ["it's"] })).toBe("CHECK (amount IN ('it''s'))");
  });
});

/**
 * A single-role uniqueness on a binary between two entities
 * (one-to-one-entity-uniqueness.spec.md, barwise-hjy): realized only where
 * the role's own column sits in its own player's table.
 */
describe("uniqueness on a binary between two entities", () => {
  function places(
    uniqueness: "role1" | "role2" | "both",
    mandatory?: "role1" | "role2" | "both",
  ) {
    const model = new ModelBuilder("Test")
      .withEntityType("Customer", { referenceMode: "customer_id" })
      .withEntityType("Order", { referenceMode: "order_nr" })
      .withBinaryFactType("Customer places Order", {
        role1: { player: "Customer", name: "places" },
        role2: { player: "Order", name: "is placed by" },
        uniqueness,
        ...(mandatory ? { mandatory } : {}),
      })
      .build();
    const schema = new RelationalMapper().map(model);
    return routeConstraints(model, schema, postgres, "postgres").clauses.map((
      c,
    ) => [c.tableName, c.sql]);
  }

  it.each(
    [
      ["no mandatory", undefined, 2],
      ["both mandatory", "both", 2],
    ] as const,
  )("routes both in an associative table (%s)", (_, mandatory, expected) => {
    const clauses = places("both", mandatory);
    expect(clauses).toHaveLength(expected);
    expect(clauses.map(([, sql]) => sql).sort()).toEqual([
      "UNIQUE (customer_id)",
      "UNIQUE (order_nr)",
    ]);
  });

  it("routes the partner's uniqueness on the column absorbed on the other side", () => {
    // Order's role mandatory: the fact is order.customer_id, single-valued
    // (each Order is placed by at most one Customer); each Customer places
    // at most one Order needs UNIQUE on it.
    expect(places("both", "role2")).toEqual([["order", "UNIQUE (customer_id)"]]);
    expect(places("both", "role1")).toEqual([["customer", "UNIQUE (order_nr)"]]);
  });

  it("routes nothing for a one-to-many, which the foreign key realizes", () => {
    expect(places("role2")).toEqual([]);
    expect(places("role2", "role2")).toEqual([]);
  });

  it("routes the partner's uniqueness on a ring absorbed into its one table", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Employee", { referenceMode: "emp_nr" })
      .withBinaryFactType("Employee succeeds Employee", {
        role1: { player: "Employee", name: "succeeds" },
        role2: { player: "Employee", name: "is succeeded by" },
        uniqueness: "both",
        mandatory: "role1",
      })
      .build();
    const schema = new RelationalMapper().map(model);
    const clauses = routeConstraints(model, schema, postgres, "postgres").clauses;
    // employee.fk_emp_nr is the successor; each one succeeds at most once.
    expect(clauses.map((c) => [c.tableName, c.sql])).toEqual([["employee", "UNIQUE (fk_emp_nr)"]]);
  });

  it("routes UNIQUE on the role an objectifying entity is not keyed on", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Person", { referenceMode: "person_id" })
      .withEntityType("Passport", { referenceMode: "passport_nr" })
      .withEntityType("Issue", { referenceMode: "issue_id" })
      .withBinaryFactType("Person holds Passport", {
        role1: { player: "Person", name: "holds" },
        role2: { player: "Passport", name: "is held by" },
        uniqueness: "both",
      })
      .withObjectifiedFactType("Person holds Passport", "Issue")
      .build();
    const schema = new RelationalMapper().map(model);
    const table = schema.tables.find((t) => t.name === "issue")!;
    const clauses = routeConstraints(model, schema, postgres, "postgres").clauses;
    // Keyed on the person; the passport is UNIQUE beside it.
    expect(table.primaryKey.columnNames).toEqual(["person_id"]);
    expect(clauses.map((c) => [c.tableName, c.sql])).toEqual([["issue", "UNIQUE (passport_nr)"]]);
  });

  it("routes one UNIQUE over every column of a composite foreign key", () => {
    const model = new OrmModel({ name: "Test" });
    const seat = model.addObjectType({ name: "Seat", kind: "entity", referenceMode: "seat_id" });
    const flight = model.addObjectType({
      name: "Flight",
      kind: "entity",
      referenceMode: "flight_id",
    });
    const assignment = model.addObjectType({
      name: "Assignment",
      kind: "entity",
      referenceMode: "assignment_id",
    });
    const ticket = model.addObjectType({
      name: "Ticket",
      kind: "entity",
      referenceMode: "ticket_nr",
    });
    const onFlight = model.addFactType({
      name: "Seat on Flight",
      roles: [{ id: "s", name: "is on", playerId: seat.id }, {
        id: "f",
        name: "carries",
        playerId: flight.id,
      }],
      readings: ["{0} is on {1}"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["s", "f"] }],
    });
    model.addObjectifiedFactType({ factTypeId: onFlight.id, objectTypeId: assignment.id });
    model.addFactType({
      name: "Ticket covers Assignment",
      roles: [{ id: "t", name: "covers", playerId: ticket.id }, {
        id: "a",
        name: "is covered by",
        playerId: assignment.id,
      }],
      readings: ["{0} covers {1}"],
      constraints: [
        { type: "internal_uniqueness", roleIds: ["t"] },
        { type: "internal_uniqueness", roleIds: ["a"] },
        { type: "mandatory", roleId: "t" },
      ],
    });
    const schema = new RelationalMapper().map(model);
    const clauses = routeConstraints(model, schema, postgres, "postgres").clauses;
    expect(clauses.map((c) => [c.tableName, c.sql])).toEqual([[
      "ticket",
      "UNIQUE (seat_id, flight_id)",
    ]]);
  });

  it("spills each one where the dialect has no UNIQUE, so the schema exports report it", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Customer", { referenceMode: "customer_id" })
      .withEntityType("Order", { referenceMode: "order_nr" })
      .withBinaryFactType("Customer places Order", {
        role1: { player: "Customer", name: "places" },
        role2: { player: "Order", name: "is placed by" },
        uniqueness: "both",
        mandatory: "role2",
      })
      .build();
    const schema = new RelationalMapper().map(model);
    const noUnique = { ...postgres, unique: "absent" as const };
    const routing = routeConstraints(model, schema, noUnique, "nounique");
    expect(routing.clauses).toEqual([]);
    expect(routing.spilled.map((s) => s.reason)).toEqual(["UNIQUE is not supported by nounique"]);
    expect(unreportedConstraintSpecs(model, schema)).toHaveLength(1);
  });

  it("treats a one-to-one ring as the two-entity case", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Message", { referenceMode: "message_id" })
      .withBinaryFactType("Message replies to Message", {
        role1: { player: "Message", name: "replies to" },
        role2: { player: "Message", name: "is replied to by" },
        uniqueness: "both",
      })
      .build();
    const schema = new RelationalMapper().map(model);
    const table = schema.tables.find((t) => t.sourceElementId === model.factTypes[0]!.id)!;
    // Keyed on both columns, each UNIQUE by itself.
    expect(
      routeConstraints(model, schema, postgres, "postgres").clauses.map((
        c,
      ) => [c.tableName, c.sql]),
    )
      .toEqual(table.primaryKey.columnNames.map((c) => [table.name, `UNIQUE (${c})`]));
    expect(table.primaryKey.columnNames).toHaveLength(2);
  });
});

/**
 * A mandatory role is enforced only by a NOT NULL column for the role in
 * its own player's table (mandatory-role-routing.spec.md, barwise-plq);
 * anywhere else it spills.
 */
describe("mandatory roles", () => {
  const spilledIn = (model: OrmModel) => {
    const schema = new RelationalMapper().map(model);
    return routeConstraints(model, schema, postgres, "postgres").spilled;
  };
  function places(uniqueness: "role2" | "spanning", mandatory: "role1" | "role2") {
    return new ModelBuilder("Test")
      .withEntityType("Customer", { referenceMode: "customer_id" })
      .withEntityType("Order", { referenceMode: "order_nr" })
      .withBinaryFactType("Customer places Order", {
        role1: { player: "Customer", name: "places" },
        role2: { player: "Order", name: "is placed by" },
        uniqueness,
        mandatory,
      })
      .build();
  }

  it("routes nothing for a role absorbed as a NOT NULL column", () => {
    expect(spilledIn(places("role2", "role2"))).toEqual([]);
  });

  it("spills the one side of a one-to-many", () => {
    const spilled = spilledIn(places("role2", "role1"));
    expect(spilled.map((s) => s.reason)).toEqual([
      "each instance must appear in another table, which no column can require",
    ]);
    expect(spilled[0]!.spec.verbalization).toMatch(/Each Customer places at least one Order/);
  });

  it("places the spill at the player's table when the role has no column", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Customer", { referenceMode: "customer_id" })
      .withEntityType("Order", { referenceMode: "order_nr" })
      .withBinaryFactType("Order is placed by Customer", {
        role1: { player: "Order", name: "is placed by" },
        role2: { player: "Customer", name: "places" },
        uniqueness: "role1",
        mandatory: "role2",
      })
      .build();
    expect(spilledIn(model).map((s) => [s.tableName, s.reason])).toEqual([
      ["customer", "each instance must appear in another table, which no column can require"],
    ]);
  });

  it("spills a role of a many-to-many", () => {
    const spilled = spilledIn(places("spanning", "role1"));
    expect(spilled.map((s) => [s.tableName, s.reason])).toEqual([
      [
        "customer_places_order",
        "each instance must appear in another table, which no column can require",
      ],
    ]);
  });

  it("names a nullable column for the role in its own player's table", () => {
    const model = places("role2", "role2");
    const schema = new RelationalMapper().map(model);
    const ft = model.getFactTypeByName("Customer places Order")!;
    const column = schema.tables
      .find((t) => t.name === "order")!
      .columns.find((c) => c.sourceRoleId === ft.roles[1]!.id)!;
    Object.assign(column, { nullable: true });
    expect(
      routeConstraints(model, schema, postgres, "postgres").spilled.map((s) => [
        s.tableName,
        s.reason,
      ]),
    ).toEqual([["order", "the role's column is nullable"]]);
  });

  it("places the spill at the table holding the role's columns, an objectifying entity's included", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Project", { referenceMode: "project_id" })
      .withEntityType("Phase", { referenceMode: "phase_code" })
      .withEntityType("Stage", { referenceMode: "stage_id" })
      .withBinaryFactType("Project has Phase", {
        role1: { player: "Project", name: "has" },
        role2: { player: "Phase", name: "is of" },
        uniqueness: "spanning",
        mandatory: "role1",
      })
      .withObjectifiedFactType("Project has Phase", "Stage")
      .build();
    expect(spilledIn(model).map((s) => [s.tableName, s.reason])).toEqual([
      ["stage", "each instance must appear in another table, which no column can require"],
    ]);
  });

  it("names a mandatory unary, whose flag column is nullable", () => {
    const model = new OrmModel({ name: "Test" });
    const person = model.addObjectType({
      name: "Person",
      kind: "entity",
      referenceMode: "person_id",
    });
    model.addFactType({
      name: "Person is alive",
      roles: [{ id: "a", name: "is alive", playerId: person.id }],
      readings: ["{0} is alive"],
      constraints: [{ type: "mandatory", roleId: "a" }],
    });
    expect(spilledIn(model).map((s) => s.reason)).toEqual([
      "a unary fact maps to a nullable flag, which no column constraint makes true",
    ]);
  });

  it("names a mandatory on the value side of an entity-value binary", () => {
    const model = new ModelBuilder("Test")
      .withEntityType("Person", { referenceMode: "person_id" })
      .withValueType("Nickname", { dataType: { name: "text" } })
      .withBinaryFactType("Person has Nickname", {
        role1: { player: "Person", name: "has" },
        role2: { player: "Nickname", name: "is of" },
        uniqueness: "role1",
        mandatory: "role2",
      })
      .build();
    expect(spilledIn(model).map((s) => [s.tableName, s.reason])).toEqual([
      ["person", "a value type has no table in which to require the role"],
    ]);
  });

  it("spills a role of an n-ary fact type", () => {
    const model = new OrmModel({ name: "Test" });
    const project = model.addObjectType({
      name: "Project",
      kind: "entity",
      referenceMode: "project_id",
    });
    const phase = model.addObjectType({
      name: "Phase",
      kind: "entity",
      referenceMode: "phase_code",
    });
    const sponsor = model.addObjectType({
      name: "Sponsor",
      kind: "entity",
      referenceMode: "sponsor_id",
    });
    model.addFactType({
      name: "Project has Phase for Sponsor",
      roles: [
        { id: "pr", name: "has", playerId: project.id },
        { id: "ph", name: "is had by", playerId: phase.id },
        { id: "sp", name: "for", playerId: sponsor.id },
      ],
      readings: ["{0} has {1} for {2}"],
      constraints: [
        { type: "internal_uniqueness", roleIds: ["pr", "ph"] },
        { type: "mandatory", roleId: "pr" },
      ],
    });
    expect(spilledIn(model).map((s) => s.reason)).toEqual([
      "each instance must appear in another table, which no column can require",
    ]);
  });
});

/**
 * A constraint over subtypes spans the subtypes' tables, so it spills at
 * the supertype's table (schema-export-subtype-constraints.spec.md,
 * barwise-lwy).
 */
describe("constraints over subtypes", () => {
  /** Party with subtypes LegalEntity and NaturalPerson, and one constraint over them. */
  function parties(
    type: "exclusion" | "exclusive_or" | "disjunctive_mandatory",
    subtypes = ["LegalEntity", "NaturalPerson"],
  ) {
    const model = new OrmModel({ name: "Test" });
    const party = model.addObjectType({
      id: "p",
      name: "Party",
      kind: "entity",
      referenceMode: "party_id",
    });
    const facts = subtypes.map((name) => {
      const sub = model.addObjectType({
        id: name,
        name,
        kind: "entity",
        referenceMode: `${name}_id`,
      });
      return model.addSubtypeFact({ id: `sf-${name}`, subtypeId: sub.id, supertypeId: party.id })
        .id;
    });
    model.addConstraint({ id: "c", type, subtypeFactIds: facts });
    const schema = new RelationalMapper().map(model);
    return routeConstraints(model, schema, postgres, "postgres").spilled;
  }

  it("spills an exclusion at the supertype's table, with its reason and pseudocode", () => {
    expect(parties("exclusion").map((s) => [s.tableName, s.reason, s.spec.pseudocode])).toEqual([
      [
        "party",
        "a rule over subtypes spans their tables, which no clause can state",
        "every instance of Party is an instance of at most one of: LegalEntity, NaturalPerson",
      ],
    ]);
  });

  it("writes the quantity for an exclusive-or and a disjunctive mandatory", () => {
    expect(parties("exclusive_or")[0]!.spec.pseudocode).toBe(
      "every instance of Party is an instance of exactly one of: LegalEntity, NaturalPerson",
    );
    expect(parties("disjunctive_mandatory", ["LegalEntity"])[0]!.spec.pseudocode).toBe(
      "every instance of Party is an instance of LegalEntity",
    );
    expect(parties("disjunctive_mandatory")[0]!.spec.pseudocode).toBe(
      "every instance of Party is an instance of at least one of: LegalEntity, NaturalPerson",
    );
  });

  // The instance each forbids, though no population can be minted for it
  // (routed-constraint-lineage.spec.md, barwise-j7j).
  it("gives each kind over subtypes an example of the instance it forbids", () => {
    expect(parties("exclusion")[0]!.spec.example).toBe(
      "Forbidden: one Party in both LegalEntity and NaturalPerson",
    );
    expect(parties("disjunctive_mandatory")[0]!.spec.example).toBe(
      "Forbidden: one Party in none of: LegalEntity, NaturalPerson",
    );
    expect(parties("disjunctive_mandatory", ["LegalEntity"])[0]!.spec.example).toBe(
      "Forbidden: one Party in none of: LegalEntity",
    );
    expect(parties("exclusive_or")[0]!.spec.example).toBe(
      "Forbidden: one Party in both LegalEntity and NaturalPerson, or one Party in none of: "
        + "LegalEntity, NaturalPerson",
    );
  });

  it("gives a one-subtype exclusive-or only its 'none of' half, and a one-subtype exclusion none", () => {
    expect(parties("exclusive_or", ["LegalEntity"])[0]!.spec.example).toBe(
      "Forbidden: one Party in none of: LegalEntity",
    );
    expect(parties("exclusion", ["LegalEntity"])[0]!.spec.example).toBe(
      "No concrete example available; see the verbalization.",
    );
  });

  it("gives no example when two subtype facts name one subtype", () => {
    const model = new OrmModel({ name: "Test" });
    model.addObjectType({ id: "p", name: "Party", kind: "entity", referenceMode: "party_id" });
    model.addObjectType({ id: "s", name: "Person", kind: "entity", referenceMode: "s_id" });
    model.addSubtypeFact({ id: "sf-1", subtypeId: "s", supertypeId: "p" });
    model.addConstraint({ id: "c", type: "exclusion", subtypeFactIds: ["sf-1", "sf-1"] });
    const schema = new RelationalMapper().map(model);
    expect(routeConstraints(model, schema, postgres, "postgres").spilled[0]!.spec.example).toBe(
      "No concrete example available; see the verbalization.",
    );
  });

  it("gives no example when a subtype does not resolve, as a shorter list would forbid an allowed one", () => {
    const model = new OrmModel({ name: "Test" });
    model.addObjectType({ id: "p", name: "Party", kind: "entity", referenceMode: "party_id" });
    const sub = model.addObjectType({
      id: "s",
      name: "Person",
      kind: "entity",
      referenceMode: "s_id",
    });
    const sf = model.addSubtypeFact({ id: "sf-s", subtypeId: sub.id, supertypeId: "p" });
    model.addConstraint({
      id: "c",
      type: "disjunctive_mandatory",
      subtypeFactIds: [sf.id, "sf-gone"],
    });
    const schema = new RelationalMapper().map(model);
    expect(routeConstraints(model, schema, postgres, "postgres").spilled[0]!.spec.example).toBe(
      "No concrete example available; see the verbalization.",
    );
  });

  it("names the supertype generically, and places no table, when no subtype fact resolves", () => {
    const model = new OrmModel({ name: "Test" });
    model.addObjectType({ id: "p", name: "Party", kind: "entity", referenceMode: "party_id" });
    model.addConstraint({ id: "c", type: "exclusion", subtypeFactIds: ["sf-gone-1", "sf-gone-2"] });
    const schema = new RelationalMapper().map(model);
    expect(
      routeConstraints(model, schema, postgres, "postgres").spilled.map((s) => [
        s.tableName,
        s.spec.pseudocode,
      ]),
    ).toEqual([[
      undefined,
      "every instance of the supertype is an instance of at most one of: sf-gone-1, sf-gone-2",
    ]]);
  });
});

describe("a choice between roles stored in one table (ddl-role-choice-check.spec.md)", () => {
  type ChoiceKind = "exclusive_or" | "disjunctive_mandatory" | "exclusion";
  const shipped = "Order is shipped to Address";
  const collected = "Order is collected from Store";
  const couriered = "Order is carried by Courier";

  /** An order with up to three optional handovers, each a column of `order`. */
  function handover(): ModelBuilder {
    return new ModelBuilder("Test")
      .withEntityType("Order", { referenceMode: "order_nr" })
      .withEntityType("Address", { referenceMode: "address_id" })
      .withEntityType("Store", { referenceMode: "store_id" })
      .withEntityType("Courier", { referenceMode: "courier_id" })
      .withBinaryFactType(shipped, {
        role1: { player: "Order", name: "is shipped to" },
        role2: { player: "Address", name: "receives" },
        uniqueness: "role1",
      })
      .withBinaryFactType(collected, {
        role1: { player: "Order", name: "is collected from" },
        role2: { player: "Store", name: "hands over" },
        uniqueness: "role1",
      })
      .withBinaryFactType(couriered, {
        role1: { player: "Order", name: "is carried by" },
        role2: { player: "Courier", name: "carries" },
        uniqueness: "role1",
      });
  }

  function routeChoice(
    model: OrmModel,
    type: ChoiceKind,
    roleIds: string[],
    dialect = "postgres",
  ) {
    model.addConstraint({ id: "choice", type, roleIds });
    const schema = new RelationalMapper().map(model);
    return {
      schema,
      routing: routeConstraints(model, schema, resolveDialectProfile(dialect), dialect),
    };
  }

  /**
   * Which rows a CHECK lets in: a table of `columns` with the clause, and
   * one insert per null/non-null combination. The database decides, so a
   * predicate that only reads right is not enough.
   */
  function accepted(columns: readonly string[], clause: string): boolean[] {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE t (${columns.join(", ")}, ${clause})`);
    const results: boolean[] = [];
    for (let mask = 0; mask < 1 << columns.length; mask++) {
      const values = columns.map((_, i) => (mask & (1 << i) ? "1" : "NULL"));
      try {
        db.exec(`INSERT INTO t VALUES (${values.join(", ")})`);
        results.push(true);
      } catch {
        results.push(false);
      }
    }
    db.close();
    return results;
  }

  /** What the rule allows, for each combination in the same order. */
  function allowed(count: number, type: ChoiceKind): boolean[] {
    return Array.from({ length: 1 << count }, (_, mask) => {
      const played = mask.toString(2).split("").filter((b) => b === "1").length;
      return type === "exclusive_or"
        ? played === 1
        : type === "exclusion"
        ? played <= 1
        : played >= 1;
    });
  }

  for (const type of ["exclusive_or", "disjunctive_mandatory", "exclusion"] as const) {
    for (const facts of [[shipped, collected], [shipped, collected, couriered]]) {
      it(`routes a ${type} over ${facts.length} roles as a CHECK the database enforces`, () => {
        const { schema, routing } = routeChoice(
          handover().build(),
          type,
          facts.map((f) => roleId(f, 1)),
        );
        expect(routing.spilled).toEqual([]);
        const checks = routing.clauses.filter((c) => c.sql.startsWith("CHECK"));
        expect(checks).toHaveLength(1);
        expect(checks[0]!.tableName).toBe("order");
        const columns = facts.map((f) =>
          schema.tables.find((t) => t.name === "order")!.columns.find((c) =>
            c.sourceRoleId === roleId(f, 1)
          )!.name
        );
        expect(accepted(columns, checks[0]!.sql)).toEqual(allowed(columns.length, type));
      });
    }
  }

  it("writes the exclusive-or in the count form", () => {
    const { routing } = routeChoice(handover().build(), "exclusive_or", [
      roleId(shipped, 1),
      roleId(collected, 1),
    ]);
    expect(routing.clauses.find((c) => c.sql.startsWith("CHECK"))!.sql).toBe(
      "CHECK (CASE WHEN address_id IS NULL THEN 0 ELSE 1 END"
        + " + CASE WHEN store_id IS NULL THEN 0 ELSE 1 END = 1)",
    );
  });

  it("spills at the common player's table on a dialect without CHECK", () => {
    // The first spanned fact type names Address first, so the spill that
    // `nearestTable` places would sit at `address`; the rule is about an
    // order's columns, and the comment goes where the CHECK would have.
    const model = new ModelBuilder("Test")
      .withEntityType("Order", { referenceMode: "order_nr" })
      .withEntityType("Address", { referenceMode: "address_id" })
      .withEntityType("Store", { referenceMode: "store_id" })
      .withBinaryFactType("Address receives Order", {
        role1: { player: "Address", name: "receives" },
        role2: { player: "Order", name: "is shipped to" },
        uniqueness: "role2",
      })
      .withBinaryFactType(collected, {
        role1: { player: "Order", name: "is collected from" },
        role2: { player: "Store", name: "hands over" },
        uniqueness: "role1",
      })
      .build();
    const { routing } = routeChoice(
      model,
      "exclusive_or",
      [roleId("Address receives Order", 2), roleId(collected, 1)],
      "snowflake",
    );
    expect(routing.clauses.filter((c) => c.sql.startsWith("CHECK"))).toEqual([]);
    expect(routing.spilled.map((s) => [s.tableName, s.reason])).toEqual([
      ["order", "CHECK is not supported by snowflake"],
    ]);
  });

  describe("keeps the spill it always had", () => {
    const asToday = (model: OrmModel, roleIds: string[], table: string) => {
      const { routing } = routeChoice(model, "exclusive_or", roleIds);
      expect(routing.clauses.filter((c) => c.sql.startsWith("CHECK"))).toEqual([]);
      expect(routing.spilled.map((s) => [s.tableName, s.reason])).toEqual([
        [table, "not expressible in SQL DDL"],
      ]);
    };

    it("for a role stored in another table", () => {
      const model = handover()
        .withBinaryFactType("Order is gifted to Address", {
          role1: { player: "Order", name: "is gifted to" },
          role2: { player: "Address", name: "is given" },
          uniqueness: "spanning",
        })
        .build();
      // `nearestTable` names the first spanned fact type in model order,
      // which is the collection, so the comment sits at `order`.
      asToday(model, [roleId("Order is gifted to Address", 1), roleId(collected, 1)], "order");
    });

    it("for a role whose column is a composite key", () => {
      const model = handover()
        .withEntityType("Party", { referenceMode: "party_id" })
        .withEntityType("Deal", { referenceMode: "deal_id" })
        .withEntityType("Signing", { referenceMode: "signing_id" })
        .withBinaryFactType("Party signs Deal", {
          role1: { player: "Party", name: "signs" },
          role2: { player: "Deal", name: "is signed by" },
          uniqueness: "spanning",
        })
        .withObjectifiedFactType("Party signs Deal", "Signing")
        .withBinaryFactType("Order is covered by Signing", {
          role1: { player: "Order", name: "is covered by" },
          role2: { player: "Signing", name: "covers" },
          uniqueness: "role1",
        })
        .build();
      const schema = new RelationalMapper().map(model);
      expect(
        schema.tables.find((t) => t.name === "order")!.columns.filter((c) =>
          c.sourceRoleId === roleId("Order is covered by Signing", 1)
        ),
      ).toHaveLength(2);
      asToday(model, [roleId("Order is covered by Signing", 1), roleId(collected, 1)], "order");
    });

    it("for a unary role, whose flag is never null", () => {
      const model = handover().build();
      const order = model.getObjectTypeByName("Order")!;
      model.addFactType({
        name: "Order is a gift",
        roles: [{ id: "gift", name: "is a gift", playerId: order.id }],
        readings: ["{0} is a gift"],
      });
      asToday(model, ["gift", roleId(collected, 1)], "order");
    });

    it("for a single role", () => {
      asToday(handover().build(), [roleId(shipped, 1)], "order");
    });

    it("for a role whose column sits in another player's table", () => {
      // Both columns are in `signing`, one each, but `party_id` there
      // is the key of the objectified fact, not a fact the party stores.
      const model = handover()
        .withEntityType("Party", { referenceMode: "party_id" })
        .withEntityType("Deal", { referenceMode: "deal_id" })
        .withEntityType("Signing", { referenceMode: "signing_id" })
        .withEntityType("Witness", { referenceMode: "witness_id" })
        .withBinaryFactType("Party signs Deal", {
          role1: { player: "Party", name: "signs" },
          role2: { player: "Deal", name: "is signed by" },
          uniqueness: "spanning",
        })
        .withObjectifiedFactType("Party signs Deal", "Signing")
        .withBinaryFactType("Signing is witnessed by Witness", {
          role1: { player: "Signing", name: "is witnessed by" },
          role2: { player: "Witness", name: "witnesses" },
          uniqueness: "role1",
        })
        .build();
      const schema = new RelationalMapper().map(model);
      const signing = schema.tables.find((t) => t.name === "signing")!;
      for (
        const r of [roleId("Party signs Deal", 1), roleId("Signing is witnessed by Witness", 1)]
      ) {
        expect(signing.columns.filter((c) => c.sourceRoleId === r)).toHaveLength(1);
      }
      asToday(
        model,
        [roleId("Party signs Deal", 1), roleId("Signing is witnessed by Witness", 1)],
        "party",
      );
    });

    it("for a role named twice", () => {
      asToday(handover().build(), [roleId(shipped, 1), roleId(shipped, 1)], "order");
    });

    it("for roles stored in two different tables", () => {
      // Each role is a column of its own player's table, so only the
      // one-table test refuses it.
      const model = handover()
        .withEntityType("City", { referenceMode: "city_id" })
        .withBinaryFactType("Store is in City", {
          role1: { player: "Store", name: "is in" },
          role2: { player: "City", name: "has" },
          uniqueness: "role1",
        })
        .build();
      asToday(model, [roleId(shipped, 1), roleId("Store is in City", 1)], "order");
    });

    it("for a role played by the row itself", () => {
      // The Store side of the collection is the store, not a column.
      asToday(handover().build(), [roleId(shipped, 1), roleId(collected, 2)], "order");
    });
  });
});
