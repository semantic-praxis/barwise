/**
 * Round-trip tests for the norma-export WS3 constructs (deontic
 * modality, object-type cardinality, fact-type derivation) and the WS2
 * diagram geometry: model -> writer -> serializer -> parser -> mapper
 * -> model, asserting each construct survives, plus spot checks that
 * the XML carries NORMA's documented encodings.
 */
import { CONCEPTUAL_DATA_TYPE_NAMES, OrmModel } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { parseNormaXml } from "../src/norma/NormaXmlParser.js";
import { serializeNormaDocument } from "../src/norma/NormaXmlSerializer.js";
import { writeOrmToNorma } from "../src/norma/NormaXmlWriter.js";
import { mapUnderNormaIds } from "./helpers/underNormaIds.js";

function buildModel(): OrmModel {
  const model = new OrmModel({ name: "Constructs" });
  const customer = model.addObjectType({
    name: "Customer",
    id: "ot-customer",
    kind: "entity",
    referenceMode: "customer_id",
    cardinality: { min: 1, max: 100 },
  });
  const order = model.addObjectType({
    name: "Order",
    id: "ot-order",
    kind: "entity",
    referenceMode: "order_number",
    cardinality: { min: 0, max: "unbounded" },
  });
  model.addFactType({
    name: "Customer places Order",
    id: "ft-places",
    roles: [
      { id: "r-places", name: "places", playerId: customer.id },
      { id: "r-placed-by", name: "is placed by", playerId: order.id },
    ],
    readings: ["{0} places {1}"],
    constraints: [
      { type: "internal_uniqueness", roleIds: ["r-placed-by"], modality: "deontic" },
      { type: "mandatory", roleId: "r-placed-by" },
    ],
  });
  model.addFactType({
    name: "Customer is preferred",
    id: "ft-preferred",
    roles: [{ id: "r-preferred", name: "is preferred", playerId: customer.id }],
    readings: ["{0} is preferred"],
    constraints: [
      { type: "internal_uniqueness", roleIds: ["r-preferred"] },
      { type: "cardinality", id: "c-pref-card", roleId: "r-preferred", min: 0, max: 10 },
    ],
    derivation: {
      kind: "semiderived",
      storage: "derived_and_stored",
      expression: "Customer placed more than 10 Orders last year",
    },
  });
  model.addFactType({
    name: "Customer is active",
    id: "ft-active",
    roles: [{ id: "r-active", name: "is active", playerId: customer.id }],
    readings: ["{0} is active"],
    constraints: [
      { type: "internal_uniqueness", roleIds: ["r-active"] },
      {
        type: "cardinality",
        id: "c-active-card",
        roleId: "r-active",
        min: 2,
        max: "unbounded",
        modality: "deontic",
      },
    ],
  });
  model.addDiagramLayout({
    name: "Main",
    positions: {
      "ot-customer": { x: 192, y: 96 },
      "ot-order": { x: 480, y: 96 },
      "ft-places": { x: 336, y: 96 },
    },
    orientations: {},
  });
  return model;
}

function roundTrip(model: OrmModel): { xml: string; back: OrmModel; } {
  const xml = serializeNormaDocument(writeOrmToNorma(model));
  return { xml, back: mapUnderNormaIds(parseNormaXml(xml)) };
}

describe("NORMA construct round-trip (WS3)", () => {
  const { xml, back } = roundTrip(buildModel());

  it("emits the documented encodings", () => {
    expect(xml).toContain('Modality="Deontic"');
    expect(xml).toContain("orm:CardinalityRange");
    expect(xml).toContain('From="1"');
    expect(xml).toContain('To="100"');
    expect(xml).toContain('DerivationCompleteness="PartiallyDerived"');
    expect(xml).toContain('DerivationStorage="Stored"');
    expect(xml).toContain("orm:DerivationNote");
    expect(xml).toContain("ormDiagram:ORMDiagram");
    expect(xml).toContain("AbsoluteBounds");
  });

  it("round-trips deontic modality; alethic stays implicit", () => {
    const ft = back.getFactTypeByName("Customer places Order")!;
    const uc = ft.internalConstraints.find((c) => c.type === "internal_uniqueness")!;
    expect(uc.modality).toBe("deontic");
    const mand = ft.internalConstraints.find((c) => c.type === "mandatory")!;
    expect(mand.modality).toBeUndefined();
  });

  it("round-trips object-type cardinality, bounded and unbounded", () => {
    expect(back.getObjectTypeByName("Customer")!.cardinality).toEqual({ min: 1, max: 100 });
    expect(back.getObjectTypeByName("Order")!.cardinality).toEqual({
      min: 0,
      max: "unbounded",
    });
  });

  it("emits unary-role cardinality on the Role element, not top-level", () => {
    expect(xml).toContain("orm:UnaryRoleCardinalityConstraint");
    // The restriction nests inside the fact's Role, so the constraint id
    // must not appear in the fact's InternalConstraints refs.
    expect(xml).not.toMatch(/InternalConstraints[^>]*>[^]*?ref="c-pref-card"/);
  });

  it("round-trips unary-role cardinality, bounded and deontic-unbounded", () => {
    const pref = back.getFactTypeByName("Customer is preferred")!;
    const prefCard = pref.internalConstraints.find((c) => c.type === "cardinality")!;
    expect(prefCard).toMatchObject({
      roleId: pref.roles[0]!.id,
      min: 0,
      max: 10,
    });
    expect(prefCard.modality).toBeUndefined();

    const active = back.getFactTypeByName("Customer is active")!;
    const activeCard = active.internalConstraints.find((c) => c.type === "cardinality")!;
    expect(activeCard).toMatchObject({
      roleId: active.roles[0]!.id,
      min: 2,
      max: "unbounded",
      modality: "deontic",
    });
  });

  it("round-trips the derivation rule", () => {
    const ft = back.getFactTypeByName("Customer is preferred")!;
    expect(ft.derivation).toBeDefined();
    expect(ft.derivation!.kind).toBe("semiderived");
    expect(ft.derivation!.storage).toBe("derived_and_stored");
    expect(ft.derivation!.expression).toBe(
      "Customer placed more than 10 Orders last year",
    );
  });

  it("a fully-derived, unstored rule omits the default attributes", () => {
    const model = new OrmModel({ name: "Defaults" });
    const a = model.addObjectType({
      name: "A",
      id: "ot-a",
      kind: "entity",
      referenceMode: "a_id",
    });
    model.addFactType({
      name: "A is active",
      id: "ft-active",
      roles: [{ id: "r-active", name: "is active", playerId: a.id }],
      readings: ["{0} is active"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-active"] }],
      derivation: { kind: "derived", expression: "A did something" },
    });
    const { xml: x, back: b } = roundTrip(model);
    expect(x).not.toContain("DerivationCompleteness");
    expect(x).not.toContain("DerivationStorage");
    const ft = b.getFactTypeByName("A is active")!;
    expect(ft.derivation!.kind).toBe("derived");
    expect(ft.derivation!.storage).toBeUndefined();
  });
});

describe("exclusive-or round-trip (norma-round-trip-completion WS1)", () => {
  function xorModel(): OrmModel {
    const model = new OrmModel({ name: "Xor" });
    const person = model.addObjectType({
      name: "Person",
      id: "ot-person",
      kind: "entity",
      referenceMode: "person_id",
    });
    model.addFactType({
      name: "Person is employed",
      id: "ft-employed",
      roles: [{ id: "r-employed", name: "is employed", playerId: person.id }],
      readings: ["{0} is employed"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-employed"] }],
    });
    model.addFactType({
      name: "Person is retired",
      id: "ft-retired",
      roles: [{ id: "r-retired", name: "is retired", playerId: person.id }],
      readings: ["{0} is retired"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-retired"] }],
    });
    model.addConstraint({
      type: "exclusive_or",
      id: "c-xor",
      roleIds: ["r-employed", "r-retired"],
    });
    return model;
  }

  it("exports the coupled pair and re-imports a single exclusive_or", () => {
    const { xml, back } = roundTrip(xorModel());
    expect(xml).toContain("orm:ExclusiveOrMandatoryConstraint");
    expect(xml).toContain("orm:ExclusiveOrExclusionConstraint");
    expect(xml).toMatch(/MandatoryConstraint[^>]*IsSimple="false"/);

    const all = back.everyConstraint().map(([c]) => c);
    const xors = all.filter((c) => c.type === "exclusive_or");
    expect(xors).toHaveLength(1);
    const expectedRoleIds = [
      back.getFactTypeByName("Person is employed")!.roles[0]!.id,
      back.getFactTypeByName("Person is retired")!.roles[0]!.id,
    ].sort();
    expect([...xors[0]!.roleIds].sort()).toEqual(expectedRoleIds);
    expect(all.some((c) => c.type === "exclusion")).toBe(false);
    expect(all.some((c) => c.type === "disjunctive_mandatory")).toBe(false);
  });

  it("collapses a pair carrying only the mandatory-side coupler", () => {
    // NORMA writes both coupler refs; a file carrying only one must
    // still collapse. Strip the exclusion-side coupler and re-import.
    const xml = serializeNormaDocument(writeOrmToNorma(xorModel()));
    const oneSided = xml.replace(/<orm:ExclusiveOrMandatoryConstraint[^/]*\/>/, "");
    expect(oneSided).not.toContain("ExclusiveOrMandatoryConstraint");
    expect(oneSided).toContain("ExclusiveOrExclusionConstraint");

    const back = mapUnderNormaIds(parseNormaXml(oneSided));
    const all = back.everyConstraint().map(([c]) => c);
    expect(all.filter((c) => c.type === "exclusive_or")).toHaveLength(1);
    expect(all.some((c) => c.type === "exclusion")).toBe(false);
    expect(all.some((c) => c.type === "disjunctive_mandatory")).toBe(false);
  });
});

describe("value-comparison round-trip (norma-round-trip-completion WS2)", () => {
  function comparisonModel(): OrmModel {
    const model = new OrmModel({ name: "Comparison" });
    const period = model.addObjectType({
      name: "ReviewPeriod",
      id: "ot-period",
      kind: "entity",
      referenceMode: "period_id",
    });
    const date = model.addObjectType({
      name: "EventDate",
      id: "ot-date",
      kind: "value",
      dataType: { name: "date" },
    });
    model.addFactType({
      name: "ReviewPeriod runs from and to",
      id: "ft-runs",
      roles: [
        { id: "r-period", name: "spans", playerId: period.id },
        { id: "r-start", name: "starts on", playerId: date.id },
        { id: "r-end", name: "ends on", playerId: date.id },
      ],
      readings: ["{0} runs from {1} to {2}"],
      constraints: [
        { type: "internal_uniqueness", roleIds: ["r-period"] },
        {
          type: "value_comparison",
          id: "c-cmp",
          roleId1: "r-start",
          roleId2: "r-end",
          operator: "<=",
          modality: "deontic",
        },
      ],
    });
    return model;
  }

  it("round-trips the constraint with its operator and modality", () => {
    const { xml, back } = roundTrip(comparisonModel());
    expect(xml).toContain("orm:ValueComparisonConstraint");
    expect(xml).toContain('Operator="LessThanOrEqual"');

    const ft = back.getFactTypeByName("ReviewPeriod runs from and to")!;
    const cmp = ft.internalConstraints.find((c) => c.type === "value_comparison")!;
    expect(cmp).toMatchObject({
      roleId1: ft.roles[1]!.id,
      roleId2: ft.roles[2]!.id,
      operator: "<=",
      modality: "deontic",
    });
  });
});

describe("default-value round-trip (norma-round-trip-completion WS3)", () => {
  it("round-trips a value-type default, preserving numeric text", () => {
    const model = new OrmModel({ name: "Defaults" });
    const status = model.addObjectType({
      name: "StatusCode",
      id: "ot-status",
      kind: "value",
      dataType: { name: "text" },
      defaultValue: "active",
    });
    model.addObjectType({
      name: "RetryCount",
      id: "ot-retry",
      kind: "value",
      dataType: { name: "integer" },
      defaultValue: "3",
    });
    const order = model.addObjectType({
      name: "Order",
      id: "ot-order",
      kind: "entity",
      referenceMode: "order_id",
    });
    model.addFactType({
      name: "Order has StatusCode",
      id: "ft-status",
      roles: [
        { id: "r-order", name: "has", playerId: order.id },
        { id: "r-status", name: "is of", playerId: status.id },
      ],
      readings: ["{0} has {1}"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-order"] }],
    });

    const { xml, back } = roundTrip(model);
    expect(xml).toContain("orm:DefaultValue");
    expect(back.getObjectTypeByName("StatusCode")!.defaultValue).toBe("active");
    expect(back.getObjectTypeByName("RetryCount")!.defaultValue).toBe("3");
    expect(back.getObjectTypeByName("Order")!.defaultValue).toBeUndefined();
  });
});

describe("sample-population round-trip (norma-round-trip-completion WS4)", () => {
  function populatedModel(): OrmModel {
    const model = new OrmModel({ name: "Populated" });
    const customer = model.addObjectType({
      name: "Customer",
      id: "ot-customer",
      kind: "entity",
      referenceMode: "customer_id",
    });
    const rating = model.addObjectType({
      name: "Rating",
      id: "ot-rating",
      kind: "value",
      dataType: { name: "integer" },
    });
    const ft = model.addFactType({
      name: "Customer gave Rating",
      id: "ft-rated",
      roles: [
        { id: "r-cust", name: "gave", playerId: customer.id },
        { id: "r-rating", name: "was given by", playerId: rating.id },
      ],
      readings: ["{0} gave {1}"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-cust"] }],
    });
    model.addPopulation({
      factTypeId: ft.id,
      instances: [
        { roleValues: { "r-cust": "C001", "r-rating": "5" } },
        { roleValues: { "r-cust": "C002", "r-rating": "4" } },
      ],
    });
    return model;
  }

  /** The population of the named fact, as sorted value pairs per role name. */
  function flatten(model: OrmModel, factName: string): Record<string, string>[] {
    const ft = model.factTypes.find((f) => f.name === factName)!;
    const byName = new Map(ft.roles.map((r) => [r.id, r.name]));
    const pops = model.populations.filter((p) => p.factTypeId === ft.id);
    return pops
      .flatMap((p) => p.instances)
      .map((i) => {
        const out: Record<string, string> = {};
        for (const [roleId, value] of Object.entries(i.roleValues)) {
          out[byName.get(roleId) ?? roleId] = value;
        }
        return out;
      })
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }

  it("emits the NORMA instance graph and synthesized reference expansion", () => {
    const { xml } = roundTrip(populatedModel());
    expect(xml).toContain("orm:FactTypeInstance");
    expect(xml).toContain("orm:ValueTypeInstance");
    expect(xml).toContain("orm:EntityTypeInstance");
    expect(xml).toContain("orm:EntityTypeRoleInstance");
    expect(xml).toContain("orm:FactTypeRoleInstance");
    // The populated entity gains NORMA's reference expansion: the injected
    // value type carrying the identifying values.
    expect(xml).toContain('Name="Customer_customer_id"');
    expect(xml).toContain(">C001<");
    expect(xml).toContain(">5<");
  });

  it("round-trips the population, entity values recovered via the expansion", () => {
    const { back } = roundTrip(populatedModel());
    expect(flatten(back, "Customer gave Rating")).toEqual([
      { "gave": "C001", "was given by": "5" },
      { "gave": "C002", "was given by": "4" },
    ]);
  });

  it("is stable from the second cycle on (no repeated expansion)", () => {
    const { back } = roundTrip(populatedModel());
    const factCount = back.factTypes.length;
    const { back: back2 } = roundTrip(back);
    expect(back2.factTypes.length).toBe(factCount);
    expect(flatten(back2, "Customer gave Rating")).toEqual(
      flatten(back, "Customer gave Rating"),
    );
  });

  it("round-trips a unary population via the entity instances", () => {
    const model = populatedModel();
    const unary = model.addFactType({
      name: "Customer is preferred",
      id: "ft-preferred",
      roles: [{
        id: "r-preferred",
        name: "is preferred",
        playerId: model.getObjectType("ot-customer")!.id,
      }],
      readings: ["{0} is preferred"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-preferred"] }],
    });
    model.addPopulation({
      factTypeId: unary.id,
      instances: [
        { roleValues: { "r-preferred": "C001" } },
        { roleValues: { "r-preferred": "C003" } },
      ],
    });

    const { xml, back } = roundTrip(model);
    expect(xml).toContain("orm:EntityTypeUnaryRoleInstance");
    expect(flatten(back, "Customer is preferred").map((r) => r["is preferred"]).sort())
      .toEqual(["C001", "C003"]);
    // The binary population is untouched by the unary rows.
    expect(flatten(back, "Customer gave Rating")).toHaveLength(2);
  });

  it("skips a value-typed unary player (no NORMA seat), without damage", () => {
    const model = new OrmModel({ name: "ValueUnary" });
    const rating = model.addObjectType({
      name: "Rating",
      id: "ot-rating",
      kind: "value",
      dataType: { name: "integer" },
    });
    const unary = model.addFactType({
      name: "Rating is extreme",
      id: "ft-extreme",
      roles: [{ id: "r-extreme", name: "is extreme", playerId: rating.id }],
      readings: ["{0} is extreme"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-extreme"] }],
    });
    model.addPopulation({
      factTypeId: unary.id,
      instances: [{ roleValues: { "r-extreme": "10" } }],
    });

    const { xml, back } = roundTrip(model);
    expect(xml).not.toContain("orm:EntityTypeUnaryRoleInstance");
    expect(back.populations).toHaveLength(0);
    expect(back.getFactTypeByName("Rating is extreme")).toBeDefined();
  });

  it("flattens a NORMA-authored instance graph on import", () => {
    // Hand-authored, mirroring the structure NORMA itself writes (verified
    // against the NORMA project's SamplePopulationTests): entity instances
    // identified through the reference fact's role declarations, fact
    // instances referencing role declarations.
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore" xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-04/ORMRoot">
  <orm:ORMModel id="_m1" Name="Cafe">
    <orm:Objects>
      <orm:EntityType id="_et_person" Name="Person" _ReferenceMode="name">
        <orm:PlayedRoles>
          <orm:Role ref="_r_pname" />
          <orm:Role ref="_r_drinker" />
        </orm:PlayedRoles>
        <orm:PreferredIdentifier ref="_uc_pref" />
        <orm:Instances>
          <orm:EntityTypeInstance id="_ei_1">
            <orm:RoleInstances><orm:EntityTypeRoleInstance ref="_ri_name_1" /></orm:RoleInstances>
          </orm:EntityTypeInstance>
        </orm:Instances>
      </orm:EntityType>
      <orm:ValueType id="_vt_name" Name="Person_name">
        <orm:PlayedRoles><orm:Role ref="_r_namev" /></orm:PlayedRoles>
        <orm:ConceptualDataType id="_cdt1" ref="_dt_variable_length_text" />
        <orm:Instances>
          <orm:ValueTypeInstance id="_vi_ada"><orm:Value>Ada</orm:Value></orm:ValueTypeInstance>
        </orm:Instances>
      </orm:ValueType>
      <orm:ValueType id="_vt_bev" Name="Beverage">
        <orm:PlayedRoles><orm:Role ref="_r_bev" /></orm:PlayedRoles>
        <orm:ConceptualDataType id="_cdt2" ref="_dt_variable_length_text" />
        <orm:Instances>
          <orm:ValueTypeInstance id="_vi_tea"><orm:Value>tea</orm:Value></orm:ValueTypeInstance>
        </orm:Instances>
      </orm:ValueType>
    </orm:Objects>
    <orm:Facts>
      <orm:Fact id="_ft_hasname" _Name="PersonHasName">
        <orm:FactRoles>
          <orm:Role id="_r_pname" Name=""><orm:RolePlayer ref="_et_person" /></orm:Role>
          <orm:Role id="_r_namev" Name="">
            <orm:RolePlayer ref="_vt_name" />
            <orm:RoleInstances>
              <orm:EntityTypeRoleInstance id="_ri_name_1" ref="_vi_ada" />
            </orm:RoleInstances>
          </orm:Role>
        </orm:FactRoles>
        <orm:ReadingOrders>
          <orm:ReadingOrder id="_ro1">
            <orm:Readings><orm:Reading id="_rd1"><orm:Data>{0} has {1}</orm:Data></orm:Reading></orm:Readings>
            <orm:RoleSequence><orm:Role ref="_r_pname" /><orm:Role ref="_r_namev" /></orm:RoleSequence>
          </orm:ReadingOrder>
        </orm:ReadingOrders>
        <orm:InternalConstraints>
          <orm:UniquenessConstraint ref="_uc_pref" />
        </orm:InternalConstraints>
      </orm:Fact>
      <orm:Fact id="_ft_drinks" _Name="PersonDrinksBeverage">
        <orm:FactRoles>
          <orm:Role id="_r_drinker" Name="">
            <orm:RolePlayer ref="_et_person" />
            <orm:RoleInstances>
              <orm:FactTypeRoleInstance id="_ri_drinker_1" ref="_ei_1" />
            </orm:RoleInstances>
          </orm:Role>
          <orm:Role id="_r_bev" Name="">
            <orm:RolePlayer ref="_vt_bev" />
            <orm:RoleInstances>
              <orm:FactTypeRoleInstance id="_ri_bev_1" ref="_vi_tea" />
            </orm:RoleInstances>
          </orm:Role>
        </orm:FactRoles>
        <orm:ReadingOrders>
          <orm:ReadingOrder id="_ro2">
            <orm:Readings><orm:Reading id="_rd2"><orm:Data>{0} drinks {1}</orm:Data></orm:Reading></orm:Readings>
            <orm:RoleSequence><orm:Role ref="_r_drinker" /><orm:Role ref="_r_bev" /></orm:RoleSequence>
          </orm:ReadingOrder>
        </orm:ReadingOrders>
        <orm:Instances>
          <orm:FactTypeInstance id="_fi_1">
            <orm:RoleInstances>
              <orm:FactTypeRoleInstance ref="_ri_drinker_1" />
              <orm:FactTypeRoleInstance ref="_ri_bev_1" />
            </orm:RoleInstances>
          </orm:FactTypeInstance>
        </orm:Instances>
      </orm:Fact>
    </orm:Facts>
    <orm:Constraints>
      <orm:UniquenessConstraint id="_uc_pref" Name="" IsInternal="true" IsPreferred="true">
        <orm:RoleSequence><orm:Role ref="_r_namev" /></orm:RoleSequence>
      </orm:UniquenessConstraint>
    </orm:Constraints>
    <orm:DataTypes>
      <orm:VariableLengthTextDataType id="_dt_variable_length_text" />
    </orm:DataTypes>
  </orm:ORMModel>
</ormRoot:ORM2>`;

    const model = mapUnderNormaIds(parseNormaXml(xml));
    const drinks = model.factTypes.find((f) => f.name === "PersonDrinksBeverage")!;
    const pops = model.populations.filter((p) => p.factTypeId === drinks.id);
    expect(pops).toHaveLength(1);
    expect(pops[0]!.instances).toHaveLength(1);
    expect(pops[0]!.instances[0]!.roleValues).toEqual({
      "_r_drinker": "Ada",
      "_r_bev": "tea",
    });
  });
});

describe("data type round-trip (barwise-ro8)", () => {
  // Derived from core's list, so a conceptual type added there is checked
  // here without anyone remembering to. The writer emitted
  // UniqueIdentifierDataType and the raw-data tags, and the parser read
  // only a fixed list of tags that lacked them, so a uuid or binary value
  // type came back with no data type at all.
  it.each(CONCEPTUAL_DATA_TYPE_NAMES.filter((name) => name !== "other"))(
    "round-trips a %s value type",
    (name) => {
      const model = new OrmModel({ name: "DataTypes" });
      model.addObjectType({ name: "Subject", id: "ot-subject", kind: "value", dataType: { name } });
      const { back } = roundTrip(model);
      expect(back.getObjectTypeByName("Subject")!.dataType?.name).toBe(name);
    },
  );

  // NORMA-authored tags the writer never emits. The parser read these two,
  // and the mapper had no entry for them, so they imported as "other".
  it.each([
    ["YesOrNoLogicalDataType", "boolean"],
    ["UnsignedTinyIntegerNumericDataType", "integer"],
  ])("imports a NORMA-authored %s as %s", (tag, name) => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore" xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-04/ORMRoot">
  <orm:ORMModel id="_m1" Name="Tags">
    <orm:Objects>
      <orm:ValueType id="_vt" Name="Subject">
        <orm:ConceptualDataType id="_cdt" ref="_dt" />
      </orm:ValueType>
    </orm:Objects>
    <orm:DataTypes>
      <orm:${tag} id="_dt" />
    </orm:DataTypes>
  </orm:ORMModel>
</ormRoot:ORM2>`;
    const model = mapUnderNormaIds(parseNormaXml(xml));
    expect(model.getObjectTypeByName("Subject")!.dataType?.name).toBe(name);
  });

  // NORMA lists UnspecifiedDataType in every file it writes, and an untyped
  // value type refers to it. Reading every tag must not turn that into
  // "other", which re-exports as text.
  it("imports a NORMA value type of Unspecified type with no data type", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore" xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-04/ORMRoot">
  <orm:ORMModel id="_m1" Name="Tags">
    <orm:Objects>
      <orm:ValueType id="_vt" Name="Subject">
        <orm:ConceptualDataType id="_cdt" ref="_dt" />
      </orm:ValueType>
    </orm:Objects>
    <orm:DataTypes>
      <orm:UnspecifiedDataType id="_dt" />
      <orm:ObjectIdOtherDataType id="_dt2" />
    </orm:DataTypes>
  </orm:ORMModel>
</ormRoot:ORM2>`;
    const model = mapUnderNormaIds(parseNormaXml(xml));
    expect(model.getObjectTypeByName("Subject")!.dataType).toBeUndefined();
  });

  // NORMA has no conceptual "other"; the writer stands it in as variable
  // length text, so it returns as text. Pinned so the collapse is a decision.
  it("returns other as text", () => {
    const model = new OrmModel({ name: "DataTypes" });
    model.addObjectType({
      name: "Subject",
      id: "ot-subject",
      kind: "value",
      dataType: { name: "other" },
    });
    const { back } = roundTrip(model);
    expect(back.getObjectTypeByName("Subject")!.dataType?.name).toBe("text");
  });
});

describe("note round-trip (norma-notes)", () => {
  it("round-trips object-type, fact-type, and model notes", () => {
    const model = new OrmModel({
      name: "Noted",
      note: "Model-level context from the domain workshop.",
    });
    const person = model.addObjectType({
      name: "Person",
      id: "ot-person",
      kind: "entity",
      referenceMode: "person_id",
      definition: "A human party.",
      note: "Modeled as person, not party -- no organizations in scope.",
    });
    const nickname = model.addObjectType({
      name: "Nickname",
      id: "ot-nick",
      kind: "value",
      dataType: { name: "text" },
      note: "Free-form; no uniqueness intended.",
    });
    model.addFactType({
      name: "Person goes by Nickname",
      id: "ft-nick",
      roles: [
        { id: "r-person", name: "goes by", playerId: person.id },
        { id: "r-nick", name: "names", playerId: nickname.id },
      ],
      readings: ["{0} goes by {1}"],
      constraints: [{ type: "internal_uniqueness", roleIds: ["r-person"] }],
      note: "Kept despite low value -- stakeholders insisted.",
    });

    const { xml, back } = roundTrip(model);
    expect(xml).toContain("orm:Notes");
    expect(xml).toContain("orm:Text");
    expect(back.note).toBe("Model-level context from the domain workshop.");
    expect(back.getObjectTypeByName("Person")!.note).toBe(
      "Modeled as person, not party -- no organizations in scope.",
    );
    // Definitions and notes stay distinct.
    expect(back.getObjectTypeByName("Person")!.definition).toBe("A human party.");
    expect(back.getObjectTypeByName("Nickname")!.note).toBe(
      "Free-form; no uniqueness intended.",
    );
    expect(back.getFactTypeByName("Person goes by Nickname")!.note).toBe(
      "Kept despite low value -- stakeholders insisted.",
    );
  });

  it("folds floating ModelNote texts into the model note on import", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore" xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-04/ORMRoot">
  <orm:ORMModel id="_m1" Name="Annotated">
    <orm:Notes><orm:Note id="_n0"><orm:Text>Own note.</orm:Text></orm:Note></orm:Notes>
    <orm:Objects>
      <orm:EntityType id="_et_a" Name="A" _ReferenceMode="id" />
    </orm:Objects>
    <orm:ModelNotes>
      <orm:ModelNote id="_mn1"><orm:Text>Floating note one.</orm:Text></orm:ModelNote>
      <orm:ModelNote id="_mn2"><orm:Text>Floating note two.</orm:Text></orm:ModelNote>
    </orm:ModelNotes>
  </orm:ORMModel>
</ormRoot:ORM2>`;
    const model = mapUnderNormaIds(parseNormaXml(xml));
    expect(model.note).toBe("Own note.\n\nFloating note one.\n\nFloating note two.");
  });
});

describe("NORMA diagram geometry round-trip (WS2)", () => {
  const { back } = roundTrip(buildModel());

  it("round-trips saved layout positions through inch coordinates", () => {
    const layout = back.getDiagramLayout("Main");
    expect(layout).toBeDefined();
    // Keyed by id on both sides. The imported model's ids are its own
    // (NORMA-prefixed object types, fresh fact types), so resolve each one
    // there: a position must land on the element it was saved for.
    const id = (name: string) =>
      (back.getObjectTypeByName(name) ?? back.getFactTypeByName(name))!.id;
    // Saved positions come back exactly.
    expect(layout!.positions).toMatchObject({
      [id("Customer")]: { x: 192, y: 96 },
      [id("Order")]: { x: 480, y: 96 },
      [id("Customer places Order")]: { x: 336, y: 96 },
    });
    // "Main" is a show-all view, so every fact type is drawn -- the two
    // unaries had no saved position and were placed, not dropped.
    expect(Object.keys(layout!.positions).sort()).toEqual(
      [
        id("Customer"),
        id("Order"),
        id("Customer places Order"),
        id("Customer is preferred"),
        id("Customer is active"),
      ].sort(),
    );
  });

  it("emits no diagram section for a model with no saved layout", () => {
    const model = new OrmModel({ name: "Bare" });
    model.addObjectType({ name: "A", id: "ot-a", kind: "entity", referenceMode: "a_id" });
    const { xml } = roundTrip(model);
    expect(xml).not.toContain("ormDiagram");
  });
});
