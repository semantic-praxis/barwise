/**
 * A NORMA constraint maps to the same barwise constraint whether or not a
 * fact type's InternalConstraints lists it (barwise-vq7).
 *
 * Phase 1 builds what a fact type lists; phase 3 picks up the rest. Phase 3
 * used to build simple mandatory, external uniqueness, role value and ring
 * constraints with its own literals, so a file's listing decided the shape:
 * a value constraint naming no value imported as one allowing nothing when
 * listed and as nothing when not. Each case maps one document twice, once
 * with the constraint listed under its fact type and once with it listed
 * nowhere, and compares every constraint the model holds.
 */
import type { OrmModel } from "@barwise/core";
import { describe, expect, it } from "vitest";
import type { NormaConstraint, NormaDocument, NormaFactType } from "../src/norma/NormaXmlTypes.js";
import { mapUnderNormaIds } from "./helpers/underNormaIds.js";

function binary(
  id: string,
  player1: string,
  player2: string,
  listed: readonly string[],
): NormaFactType {
  const role = (n: number, playerRef: string) => ({
    id: `${id}_r${n}`,
    name: `role${n}`,
    playerRef,
    isMandatory: false,
    multiplicity: "Unspecified" as const,
  });
  return {
    id,
    name: id,
    roles: [role(1, player1), role(2, player2)],
    readingOrders: [{
      id: `${id}_ro`,
      readings: [{ id: `${id}_rd`, data: "{0} relates to {1}" }],
      roleSequence: [`${id}_r1`, `${id}_r2`],
    }],
    internalConstraintRefs: [...listed],
  };
}

/** Person relates to Person (_ft1) and Person relates to Code (_ft2). */
function documentWith(nc: NormaConstraint, listed: boolean): NormaDocument {
  const refs = listed ? [nc.id] : [];
  return {
    modelId: "_model",
    modelName: "Parity",
    entityTypes: [{ id: "_person", name: "Person", referenceMode: "id", playedRoleRefs: [] }],
    valueTypes: [{ id: "_code", name: "Code", playedRoleRefs: [] }],
    objectifiedTypes: [],
    factTypes: [binary("_ft1", "_person", "_person", refs), binary("_ft2", "_person", "_code", [])],
    subtypeFacts: [],
    constraints: [nc],
    dataTypes: [],
  };
}

function constraintsOf(model: OrmModel): unknown[] {
  return [
    ...model.factTypes.flatMap((ft) =>
      ft.internalConstraints.map((c) => ({ factType: ft.id, ...c }))
    ),
    ...model.constraints,
  ];
}

const CASES: readonly (readonly [string, NormaConstraint])[] = [
  ["a simple mandatory", {
    type: "mandatory",
    id: "_m",
    name: "M",
    isSimple: true,
    isImplied: false,
    roleRefs: ["_ft1_r1"],
  }],
  ["a deontic simple mandatory", {
    type: "mandatory",
    id: "_m",
    name: "M",
    modality: "deontic",
    isSimple: true,
    isImplied: false,
    roleRefs: ["_ft1_r1"],
  }],
  ["an external uniqueness", {
    type: "uniqueness",
    id: "_u",
    name: "U",
    isInternal: false,
    isPreferred: false,
    roleRefs: ["_ft1_r2", "_ft2_r2"],
  }],
  ["a role value constraint", {
    type: "value_constraint",
    id: "_v",
    name: "V",
    roleRefs: ["_ft1_r2"],
    values: ["a", "b"],
  }],
  ["a role value constraint naming no value", {
    type: "value_constraint",
    id: "_v",
    name: "V",
    roleRefs: ["_ft1_r2"],
    values: [],
  }],
  ["a ring", {
    type: "ring",
    id: "_ring",
    name: "R",
    ringTypes: ["irreflexive"],
    roleRefs: ["_ft1_r1", "_ft1_r2"],
  }],
];

describe("a phase 3 constraint maps as it would listed (barwise-vq7)", () => {
  it.each(CASES)("%s", (_label, nc) => {
    const listed = constraintsOf(mapUnderNormaIds(documentWith(nc, true)));
    const unlisted = constraintsOf(mapUnderNormaIds(documentWith(nc, false)));
    expect(unlisted).toEqual(listed);
  });

  it("maps each non-empty case to something, so the comparison is not of two empty lists", () => {
    for (const [label, nc] of CASES) {
      const mapped = constraintsOf(mapUnderNormaIds(documentWith(nc, false)));
      if (label.includes("naming no value")) expect(mapped).toEqual([]);
      else expect(mapped, label).toHaveLength(1);
    }
  });
});
