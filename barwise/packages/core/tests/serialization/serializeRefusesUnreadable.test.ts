/**
 * barwise-942: a model the 4.0 reader would refuse is refused when it is
 * serialized, so barwise never writes a file it cannot open. A frequency
 * `min` of 0 is constructible in memory (the validator reports it there)
 * and was written without complaint, then refused on the way back in.
 */
import { describe, expect, it } from "vitest";
import type { OrmModel } from "../../src/model/OrmModel.js";
import { DeserializationError } from "../../src/serialization/deserializationError.js";
import {
  OrmYamlSerializer,
  SerializationError,
} from "../../src/serialization/OrmYamlSerializer.js";
import { ValidationEngine } from "../../src/validation/ValidationEngine.js";
import { ModelBuilder } from "../helpers/ModelBuilder.js";

function withFrequency(min: number): OrmModel {
  const model = new ModelBuilder("Freq")
    .withEntityType("Order")
    .withEntityType("Product")
    .withBinaryFactType("Order includes Product", {
      role1: { player: "Order", name: "includes" },
      role2: { player: "Product", name: "is included in" },
    })
    .build();
  const ft = model.getFactTypeByName("Order includes Product")!;
  ft.addConstraint({ type: "frequency", roleIds: [ft.roles[0]!.id], min, max: 5 });
  return model;
}

describe("serialize refuses a model whose file would not load back", () => {
  const serializer = new OrmYamlSerializer();

  it("refuses a frequency min of 0, in the reader's own words", () => {
    const model = withFrequency(0);
    let thrown: unknown;
    try {
      serializer.serialize(model);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(SerializationError);
    const err = thrown as SerializationError;
    expect(err.message).toMatch(
      /^This model cannot be saved, because the file would not load back\./,
    );
    expect(err.message).toContain(
      'in fact type "Order includes Product": min must be an integer of at least 1',
    );
    expect(err.validationResult.valid).toBe(false);
    expect(err.validationResult.errors).toHaveLength(1);
  });

  it("still lets the validator report it on the model in memory", () => {
    const diags = new ValidationEngine().validate(withFrequency(0));
    expect(diags.some((d) => d.ruleId === "constraint/frequency-invalid-min")).toBe(true);
  });

  it("writes a min of 1, which loads back", () => {
    const yaml = serializer.serialize(withFrequency(1));
    const back = serializer.deserialize(yaml);
    const ft = back.getFactTypeByName("Order includes Product")!;
    expect(ft.internalConstraints).toContainEqual(
      expect.objectContaining({ type: "frequency", min: 1, max: 5 }),
    );
  });

  it("writes the text anyway when told to, and that text is the one the reader refuses", () => {
    // The option is for a caller that never reads the text back as a
    // file (`hashModel`). Pinning that the reader refuses it is what
    // makes the default refusal more than a guess.
    const yaml = serializer.serialize(withFrequency(0), { allowUnreadable: true });
    expect(yaml).toContain("min: 0");
    expect(() => serializer.deserialize(yaml)).toThrow(DeserializationError);
  });
});
