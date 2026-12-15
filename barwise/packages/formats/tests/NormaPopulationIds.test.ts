/**
 * A NORMA export names sample-population elements by what they are, not by
 * where they sit, so inserting a row moves no other instance's id
 * (barwise-1i6).
 *
 * The writer used to number fact instances and entity instances by
 * position (`_fi<n>`, `_pi<n>`). The importer keeps a FactTypeInstance's
 * id and derives a unary row's id from its entity instance's, so a row
 * inserted at the front renumbered every later one, and diff and merge
 * paired the wrong rows. Each test exports and imports a model twice, the
 * second time with one row added before the others, and checks that every
 * row both imports carry keeps its id.
 */
import { OrmModel } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { toNormaId } from "../src/norma/normaId.js";
import { parseNormaXml } from "../src/norma/NormaXmlParser.js";
import { serializeNormaDocument } from "../src/norma/NormaXmlSerializer.js";
import { writeOrmToNorma } from "../src/norma/NormaXmlWriter.js";
import { mapUnderNormaIds } from "./helpers/underNormaIds.js";

const RATED = [
  { id: "rated-1", roleValues: { "r-cust": "C001", "r-rating": "5" } },
  { id: "rated-2", roleValues: { "r-cust": "C002", "r-rating": "4" } },
];
const VIP = [
  { id: "vip-1", roleValues: { "r-vip": "C001" } },
  { id: "vip-2", roleValues: { "r-vip": "C002" } },
];

/** Customer gave Rating, and the unary Customer is a VIP, populated. */
function populated(rated: typeof RATED, vip: typeof VIP): OrmModel {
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
  model.addFactType({
    name: "Customer gave Rating",
    id: "ft-rated",
    roles: [
      { id: "r-cust", name: "gave", playerId: customer.id },
      { id: "r-rating", name: "was given by", playerId: rating.id },
    ],
    readings: ["{0} gave {1}"],
    constraints: [{ type: "internal_uniqueness", roleIds: ["r-cust"] }],
  });
  model.addFactType({
    name: "Customer is a VIP",
    id: "ft-vip",
    roles: [{ id: "r-vip", name: "is a VIP", playerId: customer.id }],
    readings: ["{0} is a VIP"],
    constraints: [{ type: "internal_uniqueness", roleIds: ["r-vip"] }],
  });
  model.addPopulation({ factTypeId: "ft-rated", instances: rated });
  model.addPopulation({ factTypeId: "ft-vip", instances: vip });
  return model;
}

/** Imported row id by fact type name and the row's values. */
function rowIds(model: OrmModel): Map<string, string> {
  const ids = new Map<string, string>();
  for (const population of model.populations) {
    const ft = model.getFactType(population.factTypeId)!;
    for (const instance of population.instances) {
      const values = Object.values(instance.roleValues).sort().join(",");
      ids.set(`${ft.name}: ${values}`, instance.id);
    }
  }
  return ids;
}

function exportImport(model: OrmModel): OrmModel {
  return mapUnderNormaIds(parseNormaXml(serializeNormaDocument(writeOrmToNorma(model))));
}

describe("NORMA export instance ids (barwise-1i6)", () => {
  const before = rowIds(exportImport(populated(RATED, VIP)));

  it("imports every row, so the comparison below covers each one", () => {
    expect([...before.keys()].sort()).toEqual([
      "Customer gave Rating: 4,C002",
      "Customer gave Rating: 5,C001",
      "Customer is a VIP: C001",
      "Customer is a VIP: C002",
    ]);
  });

  it("keeps every other row's id when a row is inserted before them", () => {
    const after = rowIds(exportImport(populated(
      [{ id: "rated-0", roleValues: { "r-cust": "C000", "r-rating": "3" } }, ...RATED],
      [{ id: "vip-0", roleValues: { "r-vip": "C000" } }, ...VIP],
    )));
    expect(after.size).toBe(before.size + 2);
    for (const [row, id] of before) expect(after.get(row), row).toBe(id);
  });

  it("writes a fact instance under its model id", () => {
    const xml = serializeNormaDocument(writeOrmToNorma(populated(RATED, VIP)));
    const factInstanceIds = [...xml.matchAll(/<orm:FactTypeInstance id="([^"]+)"/g)]
      .map((m) => m[1])
      .sort();
    expect(factInstanceIds).toEqual(RATED.map((row) => toNormaId(row.id)).sort());
  });
});
