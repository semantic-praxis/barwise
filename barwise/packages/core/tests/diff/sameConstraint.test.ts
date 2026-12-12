/**
 * `sameConstraint`: the diff's constraint identity, asked of two constraints
 * of one model. The draft parser decides a duplicate with it (barwise-1l2).
 */
import { describe, expect, it } from "vitest";
import { sameConstraint } from "../../src/diff/constraintKey.js";
import type { Constraint } from "../../src/model/Constraint.js";

describe("sameConstraint", () => {
  it("reads an equality's two sequences in either order as one rule", () => {
    const a: Constraint = { type: "equality", roleIds1: ["r1", "r2"], roleIds2: ["s1", "s2"] };
    const b: Constraint = { type: "equality", roleIds1: ["s1", "s2"], roleIds2: ["r1", "r2"] };
    expect(sameConstraint(a, b)).toBe(true);
  });

  it("reads a ring over its two roles in either order as one rule, of one ring type", () => {
    const ring = (r1: string, r2: string, ringType: "irreflexive" | "acyclic"): Constraint => ({
      type: "ring",
      roleId1: r1,
      roleId2: r2,
      ringType,
    });
    expect(sameConstraint(ring("r1", "r2", "irreflexive"), ring("r2", "r1", "irreflexive")))
      .toBe(true);
    expect(sameConstraint(ring("r1", "r2", "irreflexive"), ring("r1", "r2", "acyclic")))
      .toBe(false);
  });

  it("keeps a subset's direction: subset and superset are not interchangeable", () => {
    const a: Constraint = { type: "subset", subsetRoleIds: ["r1"], supersetRoleIds: ["s1"] };
    const b: Constraint = { type: "subset", subsetRoleIds: ["s1"], supersetRoleIds: ["r1"] };
    expect(sameConstraint(a, b)).toBe(false);
  });

  it("reads a value constraint's values, a frequency's bounds and the modality", () => {
    const vc = (values: string[]): Constraint => ({
      type: "value_constraint",
      roleId: "r1",
      values,
    });
    expect(sameConstraint(vc(["a", "b"]), vc(["b", "a"]))).toBe(true);
    expect(sameConstraint(vc(["a", "b"]), vc(["a", "b", "c"]))).toBe(false);

    const freq = (min: number, max: number): Constraint => ({
      type: "frequency",
      roleIds: ["r1"],
      min,
      max,
    });
    expect(sameConstraint(freq(1, 3), freq(2, 5))).toBe(false);

    const mandatory: Constraint = { type: "mandatory", roleId: "r1" };
    expect(sameConstraint(mandatory, { ...mandatory, modality: "deontic" })).toBe(false);
  });
});
