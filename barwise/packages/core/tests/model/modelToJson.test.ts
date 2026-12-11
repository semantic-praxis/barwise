import { describe, expect, it } from "vitest";
import { OrmModel } from "../../src/model/OrmModel.js";
import { writeDocument } from "../../src/serialization/OrmYamlSerializer.js";

/**
 * A model's elements are in Maps, which JSON writes as `{}`, so
 * `JSON.stringify(model)` used to give a correctly named model with no
 * elements and no error (barwise-9ut; the MCP resource served one until
 * barwise-8n5).
 */
describe("JSON.stringify of an OrmModel", () => {
  const model = new OrmModel({ name: "Shop" });
  model.addObjectType({ name: "Customer", kind: "entity", referenceMode: "customer_nr" });

  it("refuses, naming the model and what to use instead", () => {
    expect(() => JSON.stringify(model)).toThrow(TypeError);
    expect(() => JSON.stringify(model)).toThrow(/OrmModel "Shop" cannot be stringified/);
    expect(() => JSON.stringify(model)).toThrow(/writeDocument\(model\)/);
  });

  it("refuses inside a larger value too", () => {
    expect(() => JSON.stringify({ result: model })).toThrow(/cannot be stringified/);
  });

  it("leaves the document it names stringifiable, with the elements in it", () => {
    const text = JSON.stringify(writeDocument(model));
    expect(text).toContain("Customer");
  });
});
