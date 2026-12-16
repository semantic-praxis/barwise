/**
 * Tests for barwise-1017: a value type whose value constraint and data
 * type admit no value in common is a model error, reported without any
 * population.
 *
 * barwise-945 checks a POPULATION against the declared domain; this
 * checks the DECLARATION against itself. Found by the counterexample law,
 * whose generator minted a value one layer admitted and the other
 * rejected, on models where no value could satisfy both.
 */
import { describe, expect, it } from "vitest";
import type { ConceptualDataTypeName, ValueRange } from "../../src/model/ObjectType.js";
import { OrmModel } from "../../src/model/OrmModel.js";
import {
  dataTypeAdmits,
  type ValueDomain,
  valueDomainPredicate,
  valueTypeAdmitsNothing,
} from "../../src/model/valueDomain.js";
import { OrmYamlSerializer } from "../../src/serialization/OrmYamlSerializer.js";
import { RULE_ID } from "../../src/validation/ruleId.js";
import { ValidationEngine } from "../../src/validation/ValidationEngine.js";

const RULE = RULE_ID.valueTypeAdmitsNothing;

/** "Person scores Score", with Score's declaration as given. */
function makeModel(
  dataType: ConceptualDataTypeName | undefined,
  values: string[],
  ranges?: ValueRange[],
): OrmModel {
  const model = new OrmModel({ name: "Test" });
  const person = model.addObjectType({
    name: "Person",
    kind: "entity",
    referenceMode: "person_id",
  });
  const score = model.addObjectType({
    name: "Score",
    kind: "value",
    valueConstraint: { values, ...(ranges ? { ranges } : {}) },
    ...(dataType ? { dataType: { name: dataType } } : {}),
  });
  model.addFactType({
    name: "Person scores Score",
    roles: [
      { name: "scores", playerId: person.id },
      { name: "is scored by", playerId: score.id },
    ],
    readings: ["{0} scores {1}", "{1} is scored by {0}"],
  });
  return model;
}

function fired(model: OrmModel) {
  return new ValidationEngine().validate(model).filter((d) => d.ruleId === RULE);
}

describe("constraint/value-type-admits-nothing", () => {
  it("reports an integer type enumerating no integer, as an error on the value type", () => {
    const model = makeModel("integer", ["v3", "v1", "v2"]);
    const diagnostics = fired(model);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.severity).toBe("error");
    expect(diagnostics[0]!.elementId).toBe(model.getObjectTypeByName("Score")!.id);
    expect(diagnostics[0]!.message).toContain('"Score"');
    expect(diagnostics[0]!.message).toContain("integer");
  });

  it("is silent when one enumerated value is admitted", () => {
    expect(fired(makeModel("integer", ["v1", "2"]))).toEqual([]);
  });

  it("reports a boolean type enumerating no boolean", () => {
    expect(fired(makeModel("boolean", ["yes", "no"]))).toHaveLength(1);
  });

  it("is silent for a type whose spellings are unchecked", () => {
    expect(fired(makeModel("date", ["soon"]))).toEqual([]);
    expect(fired(makeModel("text", ["anything"]))).toEqual([]);
  });

  it("is silent when no data type is declared", () => {
    expect(fired(makeModel(undefined, ["v1"]))).toEqual([]);
  });

  describe("ranges", () => {
    it("reports an integer type over a range holding no whole number", () => {
      expect(fired(makeModel("integer", [], [{ min: "1.2", max: "1.8" }]))).toHaveLength(1);
    });

    it("is silent for an integer type over a range holding one whole number", () => {
      expect(fired(makeModel("integer", [], [{ min: "1.2", max: "2" }]))).toEqual([]);
    });

    it("honours exclusive bounds on the whole-number check", () => {
      const range = { min: "1", max: "2", minInclusive: false, maxInclusive: false };
      expect(fired(makeModel("integer", [], [range]))).toHaveLength(1);
      expect(fired(makeModel("integer", [], [{ ...range, maxInclusive: true }]))).toEqual([]);
      expect(fired(makeModel("integer", [], [{ ...range, minInclusive: true }]))).toEqual([]);
    });

    it("reports a decimal type over an inverted or empty interval", () => {
      expect(fired(makeModel("decimal", [], [{ min: "5", max: "1" }]))).toHaveLength(1);
      const point = { min: "1", max: "1", maxInclusive: false };
      expect(fired(makeModel("decimal", [], [point]))).toHaveLength(1);
    });

    it("is silent for a decimal type over a one-point inclusive interval", () => {
      expect(fired(makeModel("decimal", [], [{ min: "1", max: "1" }]))).toEqual([]);
    });

    it("is silent for an open-ended range", () => {
      expect(fired(makeModel("integer", [], [{ min: "1.5" }]))).toEqual([]);
      expect(fired(makeModel("integer", [], [{ max: "1.5" }]))).toEqual([]);
    });

    it("is silent for a range whose bounds are not numbers", () => {
      expect(fired(makeModel("integer", [], [{ min: "a", max: "b" }]))).toEqual([]);
    });

    it("is silent when an enumeration fails but a range admits", () => {
      expect(fired(makeModel("integer", ["v1"], [{ min: "1", max: "9" }]))).toEqual([]);
    });

    it("reports when the enumeration fails and every range is empty", () => {
      const model = makeModel("integer", ["v1"], [{ min: "1.2", max: "1.8" }, {
        min: "9",
        max: "3",
      }]);
      expect(fired(model)).toHaveLength(1);
    });

    it("reports a boolean type over a numeral range holding neither 0 nor 1", () => {
      expect(fired(makeModel("boolean", ["v3"], [{ min: "5", max: "10" }]))).toHaveLength(1);
      expect(
        fired(
          makeModel("boolean", [], [{
            min: "0",
            max: "1",
            minInclusive: false,
            maxInclusive: false,
          }]),
        ),
      )
        .toHaveLength(1);
    });

    it("is silent for a boolean type over a range holding 0 or 1", () => {
      expect(fired(makeModel("boolean", [], [{ min: "0", max: "5" }]))).toEqual([]);
      expect(fired(makeModel("boolean", [], [{ min: "-3", max: "1" }]))).toEqual([]);
    });

    it("is silent for a boolean range it does not decide", () => {
      // "true" sorts above "5", so validation admits it here.
      expect(fired(makeModel("boolean", [], [{ min: "5" }]))).toEqual([]);
      expect(fired(makeModel("boolean", [], [{ min: "0x10", max: "0x20" }]))).toEqual([]);
    });
  });

  it("survives a YAML round trip on the numeric-range case", () => {
    // The bounds are strings in the file, so a range read back from YAML
    // is the case that matters: "1.2" and "1.8" must still parse as the
    // numbers the whole-number check reads.
    const serializer = new OrmYamlSerializer();
    const model = makeModel("integer", [], [{ min: "1.2", max: "1.8" }]);
    const reread = serializer.deserialize(serializer.serialize(model));
    expect(fired(reread)).toHaveLength(1);
    expect(fired(reread)[0]!.elementId).toBe(fired(model)[0]!.elementId);
  });
});

describe("valueTypeAdmitsNothing", () => {
  it("is false for an auto_counter enumerating a whole number", () => {
    expect(valueTypeAdmitsNothing({ values: ["7"] }, "auto_counter")).toBe(false);
  });

  it("is true for money over an inverted range", () => {
    expect(valueTypeAdmitsNothing({ values: [], ranges: [{ min: "2", max: "1" }] }, "money"))
      .toBe(true);
  });

  it("is true for float enumerating no number", () => {
    expect(valueTypeAdmitsNothing({ values: ["high"] }, "float")).toBe(true);
  });

  it("agrees with the predicates validation asks: a reported domain admits no probe", () => {
    // The rule claims no value can play the type. Validation decides each
    // value with dataTypeAdmits and valueDomainPredicate, so every
    // reported declaration is checked against probes chosen to slip past
    // a careless argument: whitespace and case variants of the boolean
    // spellings, numerals either side of each bound, and the bounds.
    const types: ConceptualDataTypeName[] = ["integer", "decimal", "boolean"];
    const bounds = ["-1", "0", "0.5", "1", "1.2", "1.8", "2", "5", "10"];
    const probes = [
      "0",
      "1",
      "2",
      "-1",
      "0.5",
      "1.5",
      "3",
      "7",
      "true",
      "false",
      "TRUE",
      "False",
      " true",
      "true ",
      "\u00a0true",
      " 1",
      "\u00a01",
      "\t0",
    ];
    const reached = new Set<string>();
    for (const type of types) {
      for (const min of bounds) {
        for (const max of bounds) {
          for (const minInclusive of [true, false]) {
            for (const maxInclusive of [true, false]) {
              const domain: ValueDomain = {
                values: ["v1"],
                ranges: [{ min, max, minInclusive, maxInclusive }],
              };
              if (!valueTypeAdmitsNothing(domain, type)) continue;
              reached.add(type);
              const inDomain = valueDomainPredicate(domain);
              const admitted = probes.filter((v) => inDomain(v) && dataTypeAdmits(type, v));
              expect(admitted, `${type} ${JSON.stringify(domain.ranges)}`).toEqual([]);
            }
          }
        }
      }
    }
    // Not vacuous: the sweep reaches reported declarations of every type.
    expect([...reached].sort()).toEqual([...types].sort());
  });
});
