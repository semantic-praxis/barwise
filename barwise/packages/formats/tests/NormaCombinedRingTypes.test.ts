/**
 * NORMA's whole ring type vocabulary, against barwise's (barwise-vc3).
 *
 * NORMA's `RingConstraintTypeValues` (ORM2Core.xsd) has 27 values: the
 * eight single types barwise shares, nine that combine two of them in one
 * constraint, and ten that name a property barwise has no ring type for.
 * A combined type imports as one ring constraint per part; the rest are
 * refused by name, never imported as the part barwise can say.
 */
import { type OrmModel, RING_TYPES, type RingType } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { NormaExportFormat } from "../src/norma/NormaExportFormat.js";
import { importNormaXml } from "../src/norma/NormaXmlImporter.js";
import { parseNormaXml } from "../src/norma/NormaXmlParser.js";
import { serializeNormaDocument } from "../src/norma/NormaXmlSerializer.js";
import { ringTypesFromNorma, ringTypesToNorma } from "../src/norma/ringTypes.js";
import { mapUnderNormaIds } from "./helpers/underNormaIds.js";

/** Copied from ORM2Core.xsd's `RingConstraintTypeValues`, in its order. */
const NORMA_XSD_RING_TYPES = [
  "Undefined",
  "Reflexive",
  "Irreflexive",
  "PurelyReflexive",
  "Symmetric",
  "Antisymmetric",
  "Asymmetric",
  "Transitive",
  "Intransitive",
  "StronglyIntransitive",
  "Acyclic",
  "AcyclicTransitive",
  "AcyclicIntransitive",
  "AcyclicStronglyIntransitive",
  "ReflexiveSymmetric",
  "ReflexiveAntisymmetric",
  "ReflexiveTransitive",
  "ReflexiveTransitiveAntisymmetric",
  "SymmetricTransitive",
  "SymmetricIrreflexive",
  "SymmetricIntransitive",
  "SymmetricStronglyIntransitive",
  "AsymmetricIntransitive",
  "AsymmetricStronglyIntransitive",
  "TransitiveIrreflexive",
  "TransitiveAntisymmetric",
  "TransitiveAsymmetric",
] as const;

const COMBINED: Record<string, readonly RingType[]> = {
  AcyclicTransitive: ["acyclic", "transitive"],
  AcyclicIntransitive: ["acyclic", "intransitive"],
  SymmetricTransitive: ["symmetric", "transitive"],
  SymmetricIrreflexive: ["symmetric", "irreflexive"],
  SymmetricIntransitive: ["symmetric", "intransitive"],
  AsymmetricIntransitive: ["asymmetric", "intransitive"],
  TransitiveIrreflexive: ["transitive", "irreflexive"],
  TransitiveAntisymmetric: ["transitive", "antisymmetric"],
  TransitiveAsymmetric: ["transitive", "asymmetric"],
};

const REFUSED: Record<string, RegExp> = {
  Undefined: /the ring has no type/,
  Reflexive: /no reflexive ring type/,
  ReflexiveSymmetric: /no reflexive ring type/,
  ReflexiveAntisymmetric: /no reflexive ring type/,
  ReflexiveTransitive: /no reflexive ring type/,
  ReflexiveTransitiveAntisymmetric: /no reflexive ring type/,
  StronglyIntransitive: /no strongly intransitive ring type/,
  AcyclicStronglyIntransitive: /no strongly intransitive ring type/,
  SymmetricStronglyIntransitive: /no strongly intransitive ring type/,
  AsymmetricStronglyIntransitive: /no strongly intransitive ring type/,
};

/** A one-fact model whose ring is of NORMA type `type`, listed by the fact or not. */
function ringXml(type: string, listedByFact: boolean): string {
  const listed = listedByFact
    ? `<orm:InternalConstraints><orm:RingConstraint ref="rc1" /></orm:InternalConstraints>`
    : "";
  return `<?xml version="1.0" encoding="utf-8"?>
<ormRoot:ORM2 xmlns:ormRoot="http://schemas.neumont.edu/ORM/2006-01/ORMRoot" xmlns:orm="http://schemas.neumont.edu/ORM/2006-04/ORMCore">
  <orm:ORMModel id="model1" Name="RingTest">
    <orm:Objects>
      <orm:EntityType id="et1" Name="Person" _ReferenceMode="id" />
    </orm:Objects>
    <orm:Facts>
      <orm:Fact id="ft1" _Name="PersonKnowsPerson">
        <orm:FactRoles>
          <orm:Role id="r1" _IsMandatory="false" Name="knower">
            <orm:RolePlayer ref="et1" />
          </orm:Role>
          <orm:Role id="r2" _IsMandatory="false" Name="known">
            <orm:RolePlayer ref="et1" />
          </orm:Role>
        </orm:FactRoles>
        ${listed}
      </orm:Fact>
    </orm:Facts>
    <orm:Constraints>
      <orm:RingConstraint id="rc1" Name="ring1" Type="${type}">
        <orm:RoleSequence>
          <orm:Role ref="r1" />
          <orm:Role ref="r2" />
        </orm:RoleSequence>
      </orm:RingConstraint>
    </orm:Constraints>
  </orm:ORMModel>
</ormRoot:ORM2>`;
}

/** A model's ring constraints, as (id, type) pairs in model order. */
function rings(model: OrmModel): { id: string; ringType: RingType; }[] {
  return model.everyConstraint().flatMap(([c]) =>
    c.type === "ring" ? [{ id: c.id, ringType: c.ringType }] : []
  );
}

/**
 * The model a ring XML maps to, under NORMA's own ids, so a test can see
 * which constraint id each part was given.
 */
const underNormaIds = (xml: string): OrmModel => mapUnderNormaIds(parseNormaXml(xml));

describe("NORMA ring types (barwise-vc3)", () => {
  it("accounts for every value of NORMA's ring type vocabulary", () => {
    // Every NORMA value either reads as barwise ring types or is refused
    // by name; none falls through to the unknown-value error.
    for (const type of NORMA_XSD_RING_TYPES) {
      let error: unknown;
      try {
        ringTypesFromNorma(type);
      } catch (e) {
        error = e;
      }
      if (error !== undefined) {
        expect(String(error), type).toMatch(/cannot be imported/);
        expect(REFUSED[type], type).toBeDefined();
      }
    }
    // The refusals are true only while core has neither type; a ring type
    // added there makes its NORMA combinations importable, and this fails
    // until they move out of the refused table.
    expect(RING_TYPES).not.toContain("reflexive");
    expect(RING_TYPES).not.toContain("strongly_intransitive");
    // Every barwise ring type has a NORMA name, and the tables name
    // nothing outside NORMA's list.
    for (const type of RING_TYPES) {
      const name = ringTypesToNorma([type]);
      expect(NORMA_XSD_RING_TYPES, type).toContain(name);
      expect(ringTypesFromNorma(name)).toEqual([type]);
    }
    const named = [...Object.keys(COMBINED), ...Object.keys(REFUSED)];
    for (const type of named) expect(NORMA_XSD_RING_TYPES, type).toContain(type);
  });

  for (const listedByFact of [true, false]) {
    const where = listedByFact ? "listed by its fact type" : "found only in the ring pass";
    for (const [type, parts] of Object.entries(COMBINED)) {
      it(`imports ${type}, ${where}, as one ring per part`, () => {
        expect(rings(underNormaIds(ringXml(type, listedByFact)))).toEqual(
          parts.map((ringType, i) => ({ id: i === 0 ? "rc1" : `rc1_${i + 1}`, ringType })),
        );
      });
    }
  }

  for (const [type, reason] of Object.entries(REFUSED)) {
    it(`refuses ${type} by name`, () => {
      expect(() => importNormaXml(ringXml(type, true))).toThrowError(reason);
      expect(() => importNormaXml(ringXml(type, true))).toThrowError(
        new RegExp(`Ring constraint type "${type}" in NORMA document cannot be imported`),
      );
    });
  }

  it("reads a type in any case, with or without underscores and spaces", () => {
    // The parser has always folded these; barwise's own spelling of a type
    // is one of them.
    expect(ringTypesFromNorma("purely_reflexive")).toEqual(["purely_reflexive"]);
    expect(ringTypesFromNorma("symmetric transitive")).toEqual(["symmetric", "transitive"]);
    expect(ringTypesFromNorma("ACYCLIC")).toEqual(["acyclic"]);
  });

  it("re-imports a combined ring exported as its parts", () => {
    const model = importNormaXml(ringXml("SymmetricTransitive", true));
    const text = new NormaExportFormat().export(model).text;
    expect(rings(importNormaXml(text)).map((r) => r.ringType).sort()).toEqual([
      "symmetric",
      "transitive",
    ]);
  });

  it("writes a parsed combined type back under its NORMA name", () => {
    for (const type of Object.keys(COMBINED)) {
      const doc = parseNormaXml(ringXml(type, true));
      const again = parseNormaXml(serializeNormaDocument(doc));
      const ring = again.constraints.find((c) => c.type === "ring");
      expect(ring?.type === "ring" && ringTypesToNorma(ring.ringTypes), type).toBe(type);
    }
  });
});
