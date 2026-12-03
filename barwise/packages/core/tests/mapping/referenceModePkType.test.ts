/**
 * The key type of an entity with no preferred identifying binary
 * (dbt-key-type-fidelity.spec.md, WS2).
 *
 * The mapper used to type such a key from the FIRST value type the
 * entity played, so `Order(order_id)` with one attribute `OrderTotal:
 * decimal(10,2)` got a DECIMAL(10,2) key. It now takes a type only from
 * the value type the reference mode names, and otherwise the configured
 * fallback.
 *
 * The repository sweep replaces `scripts/refmode-heuristic-audit.mjs`,
 * which copied the mapper's private `toSnake` to classify each pick. This
 * asks the mapper itself instead: map every model under two fallback
 * strategies, and a key whose type does not move with the fallback took
 * its type from a value type.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RelationalMapper } from "../../src/mapping/RelationalMapper.js";
import type { RelationalSchema } from "../../src/mapping/RelationalSchema.js";
import { preferredIdentifyingBinary } from "../../src/model/identification.js";
import type { OrmModel } from "../../src/model/OrmModel.js";
import { OrmYamlSerializer } from "../../src/serialization/OrmYamlSerializer.js";
import { ModelBuilder } from "../helpers/ModelBuilder.js";

const mapper = new RelationalMapper();

function keyType(schema: RelationalSchema, table: string): string | undefined {
  const t = schema.tables.find((x) => x.name === table);
  const pk = t?.primaryKey.columnNames[0];
  return t?.columns.find((c) => c.name === pk)?.dataType;
}

describe("referenceModePkType: an entity with no preferred identifying binary", () => {
  it("does not take its key type from an unrelated attribute", () => {
    const model = new ModelBuilder("Borrowed")
      .withEntityType("Order", { referenceMode: "order_id" })
      .withValueType("OrderTotal", { dataType: { name: "decimal", length: 10, scale: 2 } })
      .withBinaryFactType("Order has OrderTotal", {
        role1: { player: "Order", name: "has" },
        role2: { player: "OrderTotal", name: "is of" },
        uniqueness: "role1",
      })
      .build();

    expect(keyType(mapper.map(model), "order")).toBe("TEXT");
    expect(keyType(mapper.map(model, { preferredIdentifierStrategy: "integer" }), "order"))
      .toBe("INTEGER");
  });

  it("takes its key type from the value type its reference mode names", () => {
    // OrderTotal comes first, so the old first-match rule would pick it.
    const model = new ModelBuilder("Named")
      .withEntityType("Order", { referenceMode: "order_id" })
      .withValueType("OrderTotal", { dataType: { name: "decimal", length: 10, scale: 2 } })
      .withValueType("OrderId", { dataType: { name: "integer" } })
      .withBinaryFactType("Order has OrderTotal", {
        role1: { player: "Order", name: "has" },
        role2: { player: "OrderTotal", name: "is of" },
        uniqueness: "role1",
      })
      .withBinaryFactType("Order has OrderId", {
        role1: { player: "Order", name: "has" },
        role2: { player: "OrderId", name: "is of" },
        uniqueness: "both",
      })
      .build();

    expect(keyType(mapper.map(model), "order")).toBe("INTEGER");
  });

  it("maps the binary that typed the key once, as the key", () => {
    // The binary is not marked preferred, so before barwise-1074 phase 2
    // mapped it a second time: `has_order_id` beside `order_id`.
    const model = new ModelBuilder("Once")
      .withEntityType("Order", { referenceMode: "order_id" })
      .withValueType("OrderId", { dataType: { name: "integer" } })
      .withValueType("OrderTotal", { dataType: { name: "decimal", length: 10, scale: 2 } })
      .withBinaryFactType("Order has OrderId", {
        role1: { player: "Order", name: "has" },
        role2: { player: "OrderId", name: "is of" },
        uniqueness: "both",
      })
      .withBinaryFactType("Order has OrderTotal", {
        role1: { player: "Order", name: "has" },
        role2: { player: "OrderTotal", name: "is of" },
        uniqueness: "role1",
      })
      .build();

    const order = mapper.map(model).tables.find((t) => t.name === "order");
    expect(order?.columns.map((c) => c.name)).toEqual(["order_id", "order_total"]);
  });

  it("keeps that binary as a column where an objectification keys the table", () => {
    // Employment is keyed on the fact type it objectifies, so its
    // reference mode types no key and the binary is not spent: dropping it
    // too would lose employment_id altogether.
    const model = new ModelBuilder("Absorbed")
      .withEntityType("Company", { referenceMode: "company_id" })
      .withEntityType("Person", { referenceMode: "person_id" })
      .withEntityType("Employment", { referenceMode: "employment_id" })
      .withValueType("EmploymentId", { dataType: { name: "integer" } })
      .withBinaryFactType("Company employs Person", {
        role1: { player: "Company", name: "employs" },
        role2: { player: "Person", name: "works for" },
      })
      .withObjectifiedFactType("Company employs Person", "Employment")
      .withBinaryFactType("Employment has EmploymentId", {
        role1: { player: "Employment", name: "has" },
        role2: { player: "EmploymentId", name: "is of" },
        uniqueness: "both",
      })
      .build();

    const employment = mapper.map(model).tables.find((t) => t.name === "employment");
    expect(employment?.primaryKey.columnNames).toEqual(["company_id", "person_id"]);
    expect(employment?.columns.map((c) => c.name)).toContain("employment_id");
  });
});

describe("referenceModePkType over this repository's models", () => {
  const barwiseRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const files = execFileSync("git", ["ls-files", "--", "*.orm.yaml"], { cwd: barwiseRoot })
    .toString()
    .trim()
    .split("\n")
    .filter(Boolean);

  function load(file: string): OrmModel | undefined {
    try {
      return new OrmYamlSerializer().deserialize(readFileSync(join(barwiseRoot, file), "utf8"));
    } catch {
      return undefined; // a model that does not load is not this test's subject
    }
  }

  it("sees the models it is measuring", () => {
    // A sweep over zero files passes every assertion below vacuously.
    expect(files.length).toBeGreaterThan(50);
  });

  // One test per model: mapping every model twice in a single test ran
  // past the 30s limit under coverage instrumentation on a loaded machine.
  // Vitest runs a file's tests in order, so the aggregate test below sees
  // what every per-model test recorded.
  const typedFromValueType: string[] = [];
  let fallbackKeys = 0;
  // A column outside the key that traces to the same role as a key
  // column is that key mapped a second time (barwise-1074).
  const keyMappedTwice: string[] = [];

  it.each(files)("classifies the keys of %s", (file) => {
    const model = load(file);
    if (!model) return;
    const asText = mapper.map(model);
    const asInteger = mapper.map(model, { preferredIdentifierStrategy: "integer" });
    for (const t of asText.tables) {
      const keyRoles = new Set(
        t.columns
          .filter((c) => t.primaryKey.columnNames.includes(c.name) && c.sourceRoleId)
          .map((c) => c.sourceRoleId),
      );
      for (const c of t.columns) {
        if (t.primaryKey.columnNames.includes(c.name)) continue;
        if (c.sourceRoleId && keyRoles.has(c.sourceRoleId)) {
          keyMappedTwice.push(`${file}: ${t.name}.${c.name}`);
        }
      }
    }
    // Keys this function does not type: an objectified entity's comes
    // from the fact type it objectifies, a subtype's from its supertype.
    const elsewhere = new Set([
      ...model.objectifiedFactTypes.map((o) => o.objectTypeId),
      ...model.subtypeFacts.map((s) => s.subtypeId),
    ]);
    for (const ot of model.objectTypes) {
      if (ot.kind !== "entity" || preferredIdentifyingBinary(model, ot)) continue;
      if (elsewhere.has(ot.id)) continue;
      const t = asText.tables.find((x) => x.sourceElementId === ot.id);
      if (!t || t.primaryKey.columnNames.join() !== ot.referenceMode) continue;
      const table = t.name;
      const a = keyType(asText, table);
      const b = keyType(asInteger, table);
      if (a === undefined || b === undefined) continue;
      if (a === b) typedFromValueType.push(`${file}: ${ot.name}(${ot.referenceMode}) ${a}`);
      else fallbackKeys++;
    }
  });

  it("types only the keys whose reference mode names a value type", () => {
    // Measured at the commit that landed WS2: the old first-match rule
    // typed 93 of these keys from a value type, and 90 of those were an
    // unrelated attribute. The first three are the ones whose reference
    // mode names the value type; the split fixture's Room, added since,
    // is a fourth, in the fixture and in the domain generated from it.
    // A new entry here is a key typed from a value type; check that it
    // is the named one before updating the list.
    expect(typedFromValueType.sort()).toMatchInlineSnapshot(`
      [
        "docs/auction.orm.yaml: Model(model_id) TEXT",
        "examples/auction-project/domains/catalog.orm.yaml: Model(model_id) TEXT",
        "examples/transcripts/pii-redaction.orm.yaml: Reviewer(employee_id) VARCHAR(20)",
        "test-plan/fixtures/split-fixture.orm.yaml: Room(room_code) TEXT",
        "test-plan/fixtures/split-project/domains/venues.orm.yaml: Room(room_code) TEXT",
      ]
    `);
    expect(fallbackKeys).toBeGreaterThan(0);
  });

  it("maps no key a second time as an attribute", () => {
    expect(keyMappedTwice).toEqual([]);
  });
});
