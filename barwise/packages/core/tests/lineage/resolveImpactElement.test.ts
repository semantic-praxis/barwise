import { describe, expect, it } from "vitest";
import { resolveImpactElement } from "../../src/lineage/impact.js";
import type { LineageManifest } from "../../src/lineage/types.js";
import { OrmModel } from "../../src/model/OrmModel.js";

/**
 * Order Line, a name with a space, and Line Item, a name an object type and
 * a fact type both have (object type names are unique among themselves).
 */
function shop(): OrmModel {
  const m = new OrmModel({ name: "Shop" });
  m.addObjectType({ id: "Order_Line", name: "Order Line", kind: "entity", referenceMode: "nr" });
  m.addObjectType({ id: "Line_Item", name: "Line Item", kind: "entity", referenceMode: "nr" });
  m.addFactType({
    id: "Line_Entry",
    name: "Line Item",
    roles: [{ id: "Line_Entry.line", playerId: "Order_Line", name: "is listed" }],
    readings: ["{0} is listed"],
  });
  return m;
}

function recording(elementId: string): LineageManifest {
  return {
    version: 2,
    sourceModel: "shop.orm.yaml",
    sourceModelHash: "h",
    exports: [{
      artifact: "schema.sql",
      format: "ddl",
      exportedAt: "2026-12-11T00:00:00Z",
      modelHash: "h",
      sources: [{ elementId, elementType: "EntityType", elementName: elementId }],
    }],
  };
}

describe("resolveImpactElement (barwise-5m9)", () => {
  it("reads an id the model holds as that id", () => {
    expect(resolveImpactElement(shop(), "Order_Line")).toEqual({ found: "id", id: "Order_Line" });
  });

  it("reads a name one element has as its id", () => {
    expect(resolveImpactElement(shop(), "Order Line")).toEqual({
      found: "name",
      id: "Order_Line",
    });
  });

  it("reads a fact type's name as its id", () => {
    const m = shop();
    m.addFactType({
      id: "Order_Line_has_nr",
      name: "Order Line has Nr",
      roles: [{ id: "Order_Line_has_nr.line", playerId: "Order_Line", name: "has" }],
      readings: ["{0} has a number"],
    });
    expect(resolveImpactElement(m, "Order Line has Nr")).toEqual({
      found: "name",
      id: "Order_Line_has_nr",
    });
  });

  it("names every element a shared name names", () => {
    expect(resolveImpactElement(shop(), "Line Item")).toEqual({
      found: "names",
      ids: ["Line_Item", "Line_Entry"],
    });
  });

  it("prefers an id to a name another element has", () => {
    const m = shop();
    m.addObjectType({ id: "Twin", name: "Order_Line", kind: "value" });
    expect(resolveImpactElement(m, "Order_Line")).toEqual({ found: "id", id: "Order_Line" });
  });

  it("finds nothing for a reference neither an id nor a name", () => {
    expect(resolveImpactElement(shop(), "Order Lien", recording("Order_Line"))).toEqual({
      found: "nothing",
    });
  });

  it("reads an id only an export recorded, for an element since deleted", () => {
    expect(resolveImpactElement(shop(), "Gone", recording("Gone"))).toEqual({
      found: "id",
      id: "Gone",
    });
    expect(resolveImpactElement(shop(), "Gone")).toEqual({ found: "nothing" });
  });

  it("does not count an id only another model's export recorded", () => {
    const manifest = recording("Gone");
    const exp = { ...manifest.exports[0]!, sourceModel: "other.orm.yaml" };
    const scope = {
      sourceModel: "shop.orm.yaml",
      modelsBeside: ["other.orm.yaml", "shop.orm.yaml"],
    };
    expect(resolveImpactElement(shop(), "Gone", { ...manifest, exports: [exp] }, scope)).toEqual({
      found: "nothing",
    });
    // A model whose file is gone is likely this one before a rename, so it counts.
    expect(
      resolveImpactElement(shop(), "Gone", { ...manifest, exports: [exp] }, {
        sourceModel: "shop.orm.yaml",
        modelsBeside: ["shop.orm.yaml"],
      }),
    ).toEqual({ found: "id", id: "Gone" });
  });

  it("refuses a scope analyzeImpact would refuse, before reading the reference", () => {
    expect(() =>
      resolveImpactElement(shop(), "Order Lien", recording("Order_Line"), {
        sourceModel: "link.orm.yaml",
        modelsBeside: ["shop.orm.yaml"],
      })
    ).toThrow('"link.orm.yaml" is not one of the model files beside its manifest');
  });

  it("reads an id the 3.x file stated as an id", () => {
    const m = shop();
    m.recordPriorIds(new Map([["Order_Line", "ot-7"]]));
    expect(resolveImpactElement(m, "ot-7")).toEqual({ found: "id", id: "ot-7" });
  });
});
