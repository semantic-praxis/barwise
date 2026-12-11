/**
 * An unannotated table keyed on several columns imports as the fact type
 * it states (composite-key-tables.spec.md, barwise-2z1): one test per row
 * of the spec's table, each also exported and read back -- with the
 * export's annotations and without them -- so a shape the relational
 * mapper cannot write fails here rather than in a user's round trip.
 */
import { type OrmModel, ValidationEngine } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { DdlExportFormat } from "../src/ddl/DdlExportFormat.js";
import { DdlImportFormat } from "../src/ddl/DdlImportFormat.js";

const ddl = new DdlImportFormat();

/**
 * What a reader of the model sees: object types, fact types with players,
 * objectifications, internal uniquenesses, and external uniquenesses by
 * the players of their roles (requirement 6 asks for all uniquenesses;
 * PR #621 review).
 */
function shape(model: OrmModel) {
  const name = (id: string) => model.getObjectType(id)?.name ?? "?";
  const playerOf = new Map(
    model.factTypes.flatMap((f) => f.roles.map((r) => [r.id, name(r.playerId)])),
  );
  return {
    entities: model.objectTypes.filter((o) => o.kind === "entity").map((o) => o.name).sort(),
    factTypes: model.factTypes.map((f) => {
      const index = new Map(f.roles.map((r, i) => [r.id, i]));
      return {
        players: f.roles.map((r) => name(r.playerId)),
        uniques: f.internalConstraints.filter((c) => c.type === "internal_uniqueness")
          .map((c) => c.roleIds.map((id) => index.get(id)).sort()),
      };
    }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    objectified: model.objectifiedFactTypes.map((o) => name(o.objectTypeId)).sort(),
    externalUniques: model.everyConstraint().map(([c]) => c)
      .filter((c) => c.type === "external_uniqueness")
      .map((c) => c.roleIds.map((id) => playerOf.get(id) ?? "?").sort().join(","))
      .sort(),
  };
}

function roundTrips(sql: string) {
  const first = ddl.parse(sql).model;
  for (const annotate of [true, false]) {
    const { text } = new DdlExportFormat().export(first, { annotate });
    expect(shape(ddl.parse(text).model), `annotate: ${annotate}`).toEqual(shape(first));
  }
  return first;
}

const parents = `
  CREATE TABLE coverage (coverage_id INT PRIMARY KEY);
  CREATE TABLE risk (risk_id INT PRIMARY KEY);
  CREATE TABLE policy_period (policy_period_id INT PRIMARY KEY);`;

describe("a composite-key table imports as the fact type it states", () => {
  it("no other column: a fact type over the key, nothing objectified", () => {
    const sql = `CREATE TABLE course (course_id INT PRIMARY KEY);
      CREATE TABLE course_prerequisite (
        course_id INT NOT NULL REFERENCES course (course_id),
        requires_course_id INT NOT NULL REFERENCES course (course_id),
        PRIMARY KEY (course_id, requires_course_id));`;
    const { model, warnings } = ddl.parse(sql);
    expect(warnings).toEqual([]);
    expect(model.objectifiedFactTypes).toEqual([]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Course", "Course"],
      uniques: [[0, 1]],
    });
    roundTrips(sql);
  });

  it("a second schema's table of the same name is skipped with the duplicate warning", () => {
    // Without the reservation the second plain fact table collided with the
    // first one's fact type later and became a spurious entity (PR #621 review).
    const prerequisite = (schema: string) =>
      `CREATE TABLE ${schema}.course_prerequisite (
        course_id INT NOT NULL REFERENCES course (course_id),
        requires_course_id INT NOT NULL REFERENCES course (course_id),
        PRIMARY KEY (course_id, requires_course_id));`;
    const { model, warnings } = ddl.parse(`CREATE TABLE course (course_id INT PRIMARY KEY);
      ${prerequisite("a")} ${prerequisite("b")}`);
    expect(model.objectTypes.filter((o) => o.kind === "entity").map((o) => o.name)).toEqual([
      "Course",
    ]);
    expect(model.factTypes.filter((f) => / course prerequisite$/.test(f.name))).toHaveLength(1);
    expect(warnings.filter((w) => /two schemas can declare one name/.test(w))).toHaveLength(1);
  });

  it("the first schema's table of a name is read by its own shape, not the second's", () => {
    // a.link is an all-FK many-to-many; b.link has a column beside its key.
    // Keyed by unqualified name, the second table's reading overwrote the
    // first's before the duplicate guard ran (PR #621 review).
    const { model, warnings } = ddl.parse(`CREATE TABLE course (course_id INT PRIMARY KEY);
      CREATE TABLE a.link (
        course_id INT NOT NULL REFERENCES course (course_id),
        requires_course_id INT NOT NULL REFERENCES course (course_id),
        PRIMARY KEY (course_id, requires_course_id));
      CREATE TABLE b.link (
        course_id INT NOT NULL REFERENCES course (course_id),
        requires_course_id INT NOT NULL REFERENCES course (course_id),
        note VARCHAR(40), weight INT,
        PRIMARY KEY (course_id, requires_course_id));`);
    expect(model.objectifiedFactTypes).toEqual([]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Course", "Course"],
      uniques: [[0, 1]],
    });
    expect(warnings.filter((w) => /two schemas can declare one name/.test(w))).toHaveLength(1);
  });

  it("one NOT NULL column beside the key: a fact type over the key and it, unique on the key", () => {
    // C03's "For each Coverage and Risk combination, at most one
    // PolicyPeriod applies" needs the ternary.
    const sql = `${parents}
      CREATE TABLE coverage_applies (
        coverage_id INT NOT NULL REFERENCES coverage (coverage_id),
        risk_id INT NOT NULL REFERENCES risk (risk_id),
        policy_period_id INT NOT NULL REFERENCES policy_period (policy_period_id),
        PRIMARY KEY (coverage_id, risk_id));`;
    const model = roundTrips(sql);
    expect(model.objectifiedFactTypes).toEqual([]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Coverage", "Risk", "PolicyPeriod"],
      uniques: [[0, 1]],
    });
  });

  it("a nullable column beside the key cannot widen the fact: objectified, the column an attribute", () => {
    // A row with no policy period still states its coverage and risk
    // (PR #620 review).
    const sql = `${parents}
      CREATE TABLE coverage_applies (
        coverage_id INT NOT NULL REFERENCES coverage (coverage_id),
        risk_id INT NOT NULL REFERENCES risk (risk_id),
        policy_period_id INT REFERENCES policy_period (policy_period_id),
        PRIMARY KEY (coverage_id, risk_id));`;
    const model = roundTrips(sql);
    expect(shape(model).objectified).toEqual(["CoverageApplies"]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Coverage", "Risk"],
      uniques: [[0, 1]],
    });
  });

  it("several columns beside the key: objectified, the columns attributes", () => {
    const sql = `CREATE TABLE student (student_id INT PRIMARY KEY);
      CREATE TABLE section (crn INT PRIMARY KEY);
      CREATE TABLE enrollment (
        student_id INT NOT NULL REFERENCES student (student_id),
        crn INT NOT NULL REFERENCES section (crn),
        status_code VARCHAR(2) NOT NULL,
        credit_hours DECIMAL(5,2) NOT NULL,
        PRIMARY KEY (student_id, crn));`;
    const model = roundTrips(sql);
    expect(shape(model).objectified).toEqual(["Enrollment"]);
    expect(model.factTypes.map((f) => f.name)).toContain("Enrollment has StatusCode");
  });

  it("a remaining foreign key is a relationship of the objectifier, not an attribute", () => {
    const sql = `CREATE TABLE orders (order_id INT PRIMARY KEY);
      CREATE TABLE item (item_id INT PRIMARY KEY);
      CREATE TABLE supplier (supplier_id INT PRIMARY KEY);
      CREATE TABLE order_item (
        order_id INT NOT NULL REFERENCES orders (order_id),
        item_id INT NOT NULL REFERENCES item (item_id),
        supplier_id INT NOT NULL REFERENCES supplier (supplier_id),
        quantity INT NOT NULL,
        PRIMARY KEY (order_id, item_id));`;
    const model = roundTrips(sql);
    expect(shape(model).objectified).toEqual(["OrderItem"]);
    expect(
      shape(model).factTypes.some((f) =>
        f.players.includes("OrderItem") && f.players.includes("Supplier")
      ),
    ).toBe(true);
  });

  it("a column unique by itself identifies the objectifier and is never the extra role", () => {
    // C04's OrderLine: line_id is the entity's own identifier, quantity the
    // ternary's third role.
    const sql = `CREATE TABLE orders (order_id INT PRIMARY KEY);
      CREATE TABLE product_variant (variant_id INT PRIMARY KEY);
      CREATE TABLE order_line (
        order_id INT NOT NULL REFERENCES orders (order_id),
        variant_id INT NOT NULL REFERENCES product_variant (variant_id),
        quantity INT NOT NULL,
        line_id INT NOT NULL UNIQUE,
        PRIMARY KEY (order_id, variant_id));`;
    const model = roundTrips(sql);
    expect(shape(model).objectified).toEqual(["OrderLine"]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Orders", "ProductVariant", "Quantity"],
      uniques: [[0, 1]],
    });
    // An alternate identifier: unique on its value role, while the
    // primary key stays the preferred identification (PR #620 review).
    const lineId = model.getFactTypeByName("OrderLine has LineId")!;
    const valueRole = lineId.roles.find((r) => model.getObjectType(r.playerId)?.name === "LineId")!;
    expect(
      lineId.internalConstraints.some((c) =>
        c.type === "internal_uniqueness" && c.roleIds.length === 1 && c.roleIds[0] === valueRole.id
      ),
    ).toBe(true);
  });

  it("a table another table references is objectified, so the reference has a player", () => {
    const sql = `CREATE TABLE course (course_id INT PRIMARY KEY);
      CREATE TABLE section (crn INT PRIMARY KEY);
      CREATE TABLE offering (
        course_id INT NOT NULL REFERENCES course (course_id),
        crn INT NOT NULL REFERENCES section (crn),
        PRIMARY KEY (course_id, crn));
      CREATE TABLE waitlist (
        waitlist_id INT PRIMARY KEY,
        course_id INT NOT NULL,
        crn INT NOT NULL,
        FOREIGN KEY (course_id, crn) REFERENCES offering (course_id, crn));`;
    // waitlist's composite foreign key is one reference to Offering, and the
    // round trip keeps it one (barwise-f2n).
    const { model, warnings } = ddl.parse(sql);
    expect(warnings).toEqual([]);
    expect(shape(model).objectified).toEqual(["Offering"]);
    const offering = model.getObjectTypeByName("Offering")!;
    const waitlist = model.getObjectTypeByName("Waitlist")!;
    expect(
      model.factTypes.filter((ft) =>
        ft.roles.some((r) => r.playerId === waitlist.id)
        && ft.roles.some((r) => r.playerId === offering.id)
      ),
    ).toHaveLength(1);
    roundTrips(sql);
  });

  it("a referenced table's one NOT NULL column stays an attribute, not a role", () => {
    // Objectified because waitlist references it, so the fact type stays
    // over the key: one unique over only some of its roles is not one to
    // objectify (PR #620 review).
    const sql = `CREATE TABLE course (course_id INT PRIMARY KEY);
      CREATE TABLE section (crn INT PRIMARY KEY);
      CREATE TABLE offering (
        course_id INT NOT NULL REFERENCES course (course_id),
        crn INT NOT NULL REFERENCES section (crn),
        room_code VARCHAR(8) NOT NULL,
        PRIMARY KEY (course_id, crn));
      CREATE TABLE waitlist (
        waitlist_id INT PRIMARY KEY,
        offering_course_id INT NOT NULL,
        offering_crn INT NOT NULL,
        FOREIGN KEY (offering_course_id, offering_crn) REFERENCES offering (course_id, crn));`;
    const { model } = ddl.parse(sql);
    expect(shape(model).objectified).toEqual(["Offering"]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Course", "Section"],
      uniques: [[0, 1]],
    });
    expect(model.factTypes.map((f) => f.name)).toContain("Offering has RoomCode");
  });

  it("a key of one foreign key and one value is objectified, since the mapper could not write the binary", () => {
    const sql = `CREATE TABLE meter (meter_id INT PRIMARY KEY);
      CREATE TABLE meter_reading_time (
        meter_id INT NOT NULL REFERENCES meter (meter_id),
        read_at TIMESTAMP NOT NULL,
        PRIMARY KEY (meter_id, read_at));`;
    const model = roundTrips(sql);
    expect(shape(model).objectified).toEqual(["MeterReadingTime"]);
    expect(shape(model).factTypes).toContainEqual({
      players: ["Meter", "ReadAt"],
      uniques: [[0, 1]],
    });
  });

  it("two plain columns that name one value type with different types each get their own", () => {
    // channel and channel_ both guess "Channel"; the DDL side refused the
    // reading for the type difference while dbt disambiguated (PR #621 review).
    const { model, warnings } = ddl.parse(`CREATE TABLE meter (meter_id INT PRIMARY KEY);
      CREATE TABLE meter_reading (
        meter_id INT NOT NULL REFERENCES meter (meter_id),
        channel VARCHAR(4) NOT NULL,
        channel_ INT NOT NULL,
        PRIMARY KEY (meter_id, channel, channel_));`);
    expect(warnings.filter((w) => /reads as a fact type over its key/.test(w))).toEqual([]);
    const fact = model.factTypes.find((f) => / meter reading$/.test(f.name))!;
    expect(fact.roles).toHaveLength(3);
    expect(new Set(fact.roles.map((r) => r.playerId)).size).toBe(3);
  });

  it("a composite key that reaches back to its own table keeps today's reading", () => {
    // A key of one foreign key and one value, where the foreign key
    // references order_line itself through its alternate key: the reading
    // would identify OrderLine through itself, which core rejects as an
    // identification cycle (PR #621 review). Before this rule a key with a
    // value in it was an entity, which is what it stays. (A key made only
    // of foreign keys, one of them back to the table, was objectified by
    // the older rule already, cycle and all, and is unchanged here.)
    const { model, warnings } = ddl.parse(`CREATE TABLE order_line (
        parent_line_id INT NOT NULL REFERENCES order_line (line_id),
        seq INT NOT NULL,
        line_id INT NOT NULL UNIQUE,
        note VARCHAR(80),
        PRIMARY KEY (parent_line_id, seq));`);
    expect(model.objectifiedFactTypes).toEqual([]);
    // Kept, not dropped: the entity and its key, as an external uniqueness
    // over the key columns (PR #621 review).
    expect(shape(model).entities).toEqual(["OrderLine"]);
    expect(shape(model).externalUniques).toEqual(["OrderLine,Seq"]);
    expect(
      warnings.some((w) => /"order_line": its composite key references this table again/.test(w)),
    )
      .toBe(true);
    expect(
      new ValidationEngine().validate(model).filter((d) =>
        d.ruleId === "structural/identification-cycle"
      ),
    ).toEqual([]);
  });

  it("a key that is one composite foreign key is not this rule: it is one role, not several", () => {
    // (tenant_id, order_id) is one reference to orders; read as a fact type
    // it would have one role (PR #620 review). It is the key-is-reference
    // shape (key-reference-tables.spec.md). Not round-tripped: the entity
    // gets a key of its own on export (barwise-3pc).
    const { model } = ddl.parse(`CREATE TABLE orders (tenant_id INT, order_id INT,
        PRIMARY KEY (tenant_id, order_id));
      CREATE TABLE order_note (
        tenant_id INT NOT NULL, order_id INT NOT NULL, note VARCHAR(200) NOT NULL,
        PRIMARY KEY (tenant_id, order_id),
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, order_id));`);
    expect(model.objectifiedFactTypes).toEqual([]);
    expect(model.factTypes.every((f) => f.roles.length >= 2)).toBe(true);
    // An entity with one reference to orders, not one per column; the key
    // is that reference's one-to-one, so no external uniqueness
    // (composite-foreign-key-round-trip.spec.md).
    expect(shape(model).entities).toContain("OrderNote");
    expect(
      shape(model).factTypes.filter((f) =>
        f.players.includes("OrderNote")
        && f.players.includes("Orders")
      ),
    ).toEqual([
      { players: ["Orders", "OrderNote"], uniques: [[1], [0]] },
    ]);
    expect(shape(model).externalUniques).toEqual(["OrderId,TenantId"]);
  });

  it("two foreign keys in the key that share a column are declined, and read as two references", () => {
    const { model, warnings } = ddl.parse(`CREATE TABLE tenant (tenant_id INT PRIMARY KEY);
      CREATE TABLE orders (tenant_id INT, order_id INT, PRIMARY KEY (tenant_id, order_id));
      CREATE TABLE order_flag (
        tenant_id INT NOT NULL, order_id INT NOT NULL,
        PRIMARY KEY (tenant_id, order_id),
        FOREIGN KEY (tenant_id) REFERENCES tenant (tenant_id),
        FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, order_id));`);
    expect(model.factTypes.some((f) => / order flag$/.test(f.name))).toBe(false);
    // The entity, with one reference per foreign key, the column they share
    // in both; the key is the orders reference's one-to-one
    // (composite-foreign-key-round-trip.spec.md).
    expect(shape(model).entities).toContain("OrderFlag");
    const refs = shape(model).factTypes.filter((f) => f.players.includes("OrderFlag"));
    expect(refs).toEqual([
      { players: ["Orders", "OrderFlag"], uniques: [[1], [0]] },
      { players: ["Tenant", "OrderFlag"], uniques: [[1]] },
    ]);
    expect(shape(model).externalUniques).toEqual(["OrderId,TenantId"]);
    // Not even attempted: without the guard the rule tried two roles over
    // one column, failed, and fell back with a warning.
    expect(warnings.filter((w) => /reads as a fact type over its key/.test(w))).toEqual([]);
  });

  it("a foreign key lying partly inside the key is declined, and read as one reference, beside one wholly inside", () => {
    // (order_id) is wholly inside the key; (warehouse_id, bin_id) has
    // bin_id inside and warehouse_id outside (PR #621 review). This pins the
    // outcome, not compositeReading's guard alone: with the guard removed,
    // buildRelationship still refuses a role that is part of a wider foreign
    // key and the table falls back silently to the same model. Checked by
    // mutation; the guard spares the attempt and states requirement 4.
    const { model, warnings } = ddl.parse(`CREATE TABLE orders (order_id INT PRIMARY KEY);
      CREATE TABLE bin (warehouse_id INT, bin_id INT, PRIMARY KEY (warehouse_id, bin_id));
      CREATE TABLE pick (
        order_id INT NOT NULL REFERENCES orders (order_id),
        bin_id INT NOT NULL,
        warehouse_id INT NOT NULL,
        PRIMARY KEY (order_id, bin_id),
        FOREIGN KEY (warehouse_id, bin_id) REFERENCES bin (warehouse_id, bin_id));`);
    expect(model.objectifiedFactTypes).toEqual([]);
    expect(model.factTypes.some((f) => / pick$/.test(f.name))).toBe(false);
    // The entity, with one reference to bin over both its columns. The key
    // names bin_id alone, part of that reference, which no role stands for,
    // so it is refused rather than widened
    // (composite-foreign-key-round-trip.spec.md).
    expect(shape(model).entities).toContain("Pick");
    expect(shape(model).factTypes.filter((f) => f.players.includes("Pick")).map((f) => f.players))
      .toEqual([["Bin", "Pick"], ["Orders", "Pick"]]);
    expect(shape(model).externalUniques).not.toContain("Bin,Orders");
    expect(
      warnings.filter((w) =>
        /"pick": composite PRIMARY KEY \(order_id, bin_id\) covers only part of the composite foreign key \(warehouse_id, bin_id\)/
          .test(w)
      ),
    )
      .toHaveLength(1);
    expect(warnings.filter((w) => /reads as a fact type over its key/.test(w))).toEqual([]);
  });

  it("a partly-inside foreign key keeps the older reading: whole foreign keys that make the key", () => {
    // PRIMARY KEY (a_id, b_id) with FK(a_id), FK(b_id) and FK(b_id, c_id):
    // the composite reading declines it, and the reading from before the
    // spec -- an objectified relationship over the two whole foreign keys --
    // must survive (requirement 4; PR #621 review).
    const { model } = ddl.parse(`CREATE TABLE a (a_id INT PRIMARY KEY);
      CREATE TABLE b (b_id INT PRIMARY KEY);
      CREATE TABLE c (b_id INT, c_id INT, PRIMARY KEY (b_id, c_id));
      CREATE TABLE link (
        a_id INT NOT NULL REFERENCES a (a_id),
        b_id INT NOT NULL REFERENCES b (b_id),
        c_id INT NOT NULL,
        PRIMARY KEY (a_id, b_id),
        FOREIGN KEY (b_id, c_id) REFERENCES c (b_id, c_id));`);
    expect(shape(model).objectified).toEqual(["Link"]);
  });

  it("a key of values alone keeps today's reading: an entity with an external uniqueness", () => {
    // Not round-tripped here; the external uniqueness is now the entity's
    // preferred identifier (annotation-preferred-identifier.spec.md).
    const { model } = ddl.parse(`CREATE TABLE exchange_rate (
      currency VARCHAR(3) NOT NULL, rate_date DATE NOT NULL, rate DECIMAL(12,6) NOT NULL,
      PRIMARY KEY (currency, rate_date));`);
    expect(model.objectifiedFactTypes).toEqual([]);
    expect(
      model.everyConstraint().map(([c]) => c).some((c) => c.type === "external_uniqueness"),
    )
      .toBe(true);
  });
});
