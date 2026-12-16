/**
 * A role cardinality on NORMA export (barwise-icw): its id goes through the
 * writer's repeat rule like every other constraint id, and a second
 * cardinality on one role, which NORMA's Role has no seat for, is reported
 * as a constraint spec instead of left out without a word.
 */
import { type InternalConstraint, OrmModel } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { NormaExportFormat } from "../src/norma/NormaExportFormat.js";
import type { NormaDocument } from "../src/norma/NormaXmlTypes.js";
import { writeOrmToNorma } from "../src/norma/NormaXmlWriter.js";

/** Customer is active (unary) and Customer is preferred (unary). */
function model(active: InternalConstraint[], preferred: InternalConstraint[] = []): OrmModel {
  const m = new OrmModel({ name: "Cardinality" });
  const customer = m.addObjectType({
    name: "Customer",
    id: "ot-customer",
    kind: "entity",
    referenceMode: "customer_id",
  });
  m.addFactType({
    name: "Customer is active",
    id: "ft-active",
    roles: [{ id: "r-active", name: "is active", playerId: customer.id }],
    readings: ["{0} is active"],
    constraints: active,
  });
  m.addFactType({
    name: "Customer is preferred",
    id: "ft-preferred",
    roles: [{ id: "r-preferred", name: "is preferred", playerId: customer.id }],
    readings: ["{0} is preferred"],
    constraints: preferred,
  });
  return m;
}

/** Every constraint id the document carries: top level and on roles. */
function constraintIds(doc: NormaDocument): string[] {
  return [
    ...doc.constraints.map((c) => c.id),
    ...doc.factTypes.flatMap((ft) =>
      ft.roles.flatMap((r) => (r.cardinality ? [r.cardinality.id] : []))
    ),
  ];
}

const card = (id: string, roleId: string, max: number): InternalConstraint => ({
  type: "cardinality",
  id,
  roleId,
  min: 0,
  max,
});

describe("a role cardinality's id goes through the repeat rule", () => {
  it.each(
    [
      ["in the same fact type", [card("c-1", "r-active", 5), {
        type: "mandatory" as const,
        id: "c-1",
        roleId: "r-active",
      }], []],
      ["in a later fact type", [card("c-1", "r-active", 5)], [{
        type: "mandatory" as const,
        id: "c-1",
        roleId: "r-preferred",
      }]],
      ["as another cardinality", [card("c-1", "r-active", 5)], [card("c-1", "r-preferred", 3)]],
    ] as const,
  )("never writes one id twice when it repeats %s", (_where, active, preferred) => {
    const ids = constraintIds(writeOrmToNorma(model([...active], [...preferred])));
    expect(ids).toHaveLength(1);
  });

  it("drops a cardinality whose id a fact type written before it already holds", () => {
    const doc = writeOrmToNorma(
      model([{ type: "mandatory", id: "c-1", roleId: "r-active" }], [
        card("c-1", "r-preferred", 3),
      ]),
    );
    const preferred = doc.factTypes.find((ft) => ft.name === "Customer is preferred")!;
    expect(preferred.roles[0]!.cardinality).toBeUndefined();
    expect(constraintIds(doc)).toHaveLength(1);
  });
});

describe("a second cardinality on one role is reported", () => {
  it("writes the first and reports the second as a constraint spec", () => {
    const m = model([
      card("c-1", "r-active", 5),
      { ...card("c-2", "r-active", 3), modality: "deontic" },
    ]);
    const doc = writeOrmToNorma(m);
    const active = doc.factTypes.find((ft) => ft.name === "Customer is active")!;
    expect(active.roles[0]!.cardinality?.ranges).toEqual([{ from: 0, to: 5 }]);

    const result = new NormaExportFormat().export(m);
    expect(result.constraintSpecs).toHaveLength(1);
    expect(result.constraintSpecs![0]!.verbalization).toMatch(/3/);
  });

  it("reports nothing when each role has one cardinality", () => {
    const result = new NormaExportFormat().export(
      model([card("c-1", "r-active", 5)], [card("c-2", "r-preferred", 3)]),
    );
    expect(result.constraintSpecs).toBeUndefined();
  });
});
