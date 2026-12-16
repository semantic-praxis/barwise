/**
 * The id a merged element takes when its own is already held: the model's
 * suffix rule on it (iri-identity 6d, decision 5), the same on every merge
 * (barwise-yg5, when it came from the installed generator). One case per
 * kind, so the rule does not rest only on the merge law drawing colliding
 * ids by chance; a clash across kinds; and the case where a constraint
 * names the second of two repeated facts that both took suffixed ids.
 */
import { describe, expect, it } from "vitest";
import { diffModels } from "../../src/diff/ModelDiff.js";
import { MERGE_DIFF_OPTIONS, mergeAndValidate } from "../../src/diff/ModelMerge.js";
import { OrmModel } from "../../src/model/OrmModel.js";

function entities(m: OrmModel, ...ids: string[]): OrmModel {
  for (const id of ids) {
    m.addObjectType({ id, name: id.toUpperCase(), kind: "entity", referenceMode: `${id}_id` });
  }
  return m;
}

function factType(m: OrmModel, id: string, player: string): void {
  m.addFactType({
    id,
    name: `${player.toUpperCase()} is ${id}`,
    roles: [{ id: `${id}r`, name: "is", playerId: player }],
    readings: [`{0} is ${id}`],
  });
}

/** Keep the existing side and take the incoming additions. */
function mergeKeeping(existing: OrmModel, incoming: OrmModel): OrmModel {
  const { deltas } = diffModels(existing, incoming, MERGE_DIFF_OPTIONS);
  const policy = new Set(deltas.flatMap((d, i) => (d.kind === "removed" ? [] : [i])));
  const result = mergeAndValidate(existing, incoming, {
    deltas,
    matching: "id-first",
    recognizeRenames: false,
  }, policy);
  expect(result.model).not.toBeNull();
  return result.model!;
}

describe("a held id takes the suffix rule, the same on every merge", () => {
  it("subtype facts", () => {
    const existing = entities(new OrmModel({ name: "M" }), "a", "b", "c");
    existing.addSubtypeFact({ id: "sf1", subtypeId: "b", supertypeId: "a" });
    const incoming = entities(new OrmModel({ name: "M" }), "a", "b", "c");
    incoming.addSubtypeFact({ id: "sf1", subtypeId: "c", supertypeId: "a" });
    const ids = () => mergeKeeping(existing, incoming).subtypeFacts.map((sf) => sf.id);
    const once = ids();
    expect(once).toEqual(["sf1", "sf1_2"]);
    expect(ids()).toEqual(once);
  });

  it("objectifications", () => {
    const build = (ft: string, ot: string) => {
      const m = entities(new OrmModel({ name: "M" }), "a", "c", "d");
      factType(m, "f1", "a");
      factType(m, "f2", "a");
      m.addObjectifiedFactType({ id: "of1", factTypeId: ft, objectTypeId: ot });
      return m;
    };
    const existing = build("f1", "c");
    const incoming = build("f2", "d");
    const ids = () => mergeKeeping(existing, incoming).objectifiedFactTypes.map((o) => o.id);
    const once = ids();
    expect(once).toEqual(["of1", "of1_2"]);
    expect(ids()).toEqual(once);
  });

  it("populations", () => {
    const build = (ft: string) => {
      const m = entities(new OrmModel({ name: "M" }), "a");
      factType(m, "f1", "a");
      factType(m, "f2", "a");
      m.addPopulation({ id: "pop1", factTypeId: ft, instances: [] });
      return m;
    };
    const existing = build("f1");
    const incoming = build("f2");
    const ids = () => mergeKeeping(existing, incoming).populations.map((p) => p.id);
    const once = ids();
    expect(once).toEqual(["pop1", "pop1_2"]);
    expect(ids()).toEqual(once);
  });
});

describe("an id held by another kind", () => {
  it("is suffixed too, since a 4.0 model gives one id one element", () => {
    const existing = entities(new OrmModel({ name: "M" }), "a");
    factType(existing, "f1", "a");
    const incoming = entities(new OrmModel({ name: "M" }), "a");
    factType(incoming, "f1", "a");
    // The incoming population states the id the base's object type holds.
    incoming.addPopulation({ id: "a", factTypeId: "f1", instances: [] });
    expect(mergeKeeping(existing, incoming).populations.map((p) => p.id)).toEqual(["a_2"]);
  });
});

describe("a constraint follows a subtype fact to its suffixed id", () => {
  it("names both of two repeated incoming facts, not the first twice", () => {
    const existing = entities(new OrmModel({ name: "M" }), "a", "b", "c", "d");
    existing.addSubtypeFact({ id: "sf1", subtypeId: "b", supertypeId: "a" });
    existing.addSubtypeFact({ id: "sf2", subtypeId: "c", supertypeId: "a" });
    // The incoming model, loaded leniently, repeats one pair under the ids
    // the existing model already holds, and constrains both.
    const incoming = entities(new OrmModel({ name: "M" }), "a", "b", "c", "d");
    for (const id of ["sf1", "sf2"]) {
      incoming.addSubtypeFact({ id, subtypeId: "d", supertypeId: "a" }, {
        skipPlayerValidation: true,
      });
    }
    incoming.addConstraint({ type: "exclusion", id: "x", subtypeFactIds: ["sf1", "sf2"] });

    const merged = mergeKeeping(existing, incoming);
    const overD = merged.subtypeFacts.filter((sf) => sf.subtypeId === "d").map((sf) => sf.id);
    expect(overD).toHaveLength(2);
    expect(merged.getConstraint("x")).toMatchObject({ subtypeFactIds: overD });
  });
});

describe("re-merging an earlier merge's output", () => {
  // That output holds the first suffix, so a further collision on the same
  // preferred id has to walk to the next (from the retroactive review of
  // #734: no test reached it, and dropping the walk passed every test).
  it("walks past a suffixed id the input already holds", () => {
    const existing = entities(new OrmModel({ name: "M" }), "a", "b", "c", "d");
    existing.addSubtypeFact({ id: "s", subtypeId: "b", supertypeId: "a" });
    existing.addSubtypeFact({ id: "s_2", subtypeId: "c", supertypeId: "a" });
    const incoming = entities(new OrmModel({ name: "M" }), "a", "b", "c", "d");
    incoming.addSubtypeFact({ id: "s", subtypeId: "d", supertypeId: "a" });
    const ids = () => mergeKeeping(existing, incoming).subtypeFacts.map((sf) => sf.id);
    const once = ids();
    expect(once).toEqual(["s", "s_2", "s_3"]);
    expect(ids()).toEqual(once);
  });
});

describe("a constraint across fact types whose id a fact type's own already took (barwise-qzh)", () => {
  /** Two fact types of `a` playing both roles, `f1` and `f2`, f2 holding `own`. */
  const withF2 = (...own: ReturnType<typeof ring>[]): OrmModel => {
    const m = entities(new OrmModel({ name: "M" }), "a");
    for (const id of ["f1", "f2"]) {
      m.addFactType({
        id,
        name: `A ${id} A`,
        roles: [{ id: `${id}x`, name: "x", playerId: "a" }, {
          id: `${id}y`,
          name: "y",
          playerId: "a",
        }],
        readings: [`{0} ${id} {1}`],
        constraints: id === "f2" ? own : [],
      });
    }
    return m;
  };
  const subset = (id: string) => ({
    type: "subset" as const,
    id,
    subsetRoleIds: ["f1x", "f1y"],
    supersetRoleIds: ["f2x", "f2y"],
  });
  const ring = (id: string) => ({
    type: "ring" as const,
    id,
    roleId1: "f2x",
    roleId2: "f2y",
    ringType: "irreflexive" as const,
  });
  const constraintIds = (m: OrmModel) => m.everyConstraint().map(([c]) => `${c.type}:${c.id}`);

  it("keeps the fact type's own under its id and suffixes the one placed after it", () => {
    // The base holds the subset as c1; the incoming model holds it as c2 and
    // gives c1 to a ring in f2. The diff pairs the subsets by content.
    const existing = withF2();
    existing.addConstraint(subset("c1"));
    const incoming = withF2(ring("c1"));
    incoming.addConstraint(subset("c2"));

    const ids = () => constraintIds(mergeKeeping(existing, incoming));
    const once = ids();
    expect(once).toEqual(["ring:c1", "subset:c1_2"]);
    expect(ids()).toEqual(once);
  });

  it("suffixes an incoming one whose id a base fact type's own holds", () => {
    // The mirror: the base's f2 keeps its ring as c5, and the incoming model
    // adds a subset under c5, its own ring paired with the base's by content.
    const existing = withF2(ring("c5"));
    const incoming = withF2(ring("r"));
    incoming.addConstraint(subset("c5"));
    expect(constraintIds(mergeKeeping(existing, incoming))).toEqual(["ring:c5", "subset:c5_2"]);
  });

  /**
   * `withF2(...own)` with an entity b identified by an external uniqueness
   * under `uniquenessId` over two fact types of its own.
   */
  const identified = (uniquenessId: string, own: ReturnType<typeof ring>[]) => {
    const m = withF2(...own);
    m.addObjectType({ id: "b", name: "B", kind: "entity", referenceMode: "b_id" });
    for (const id of ["g1", "g2"]) {
      m.addFactType({
        id,
        name: `B ${id} A`,
        roles: [{ id: `${id}b`, name: "b", playerId: "b" }, {
          id: `${id}a`,
          name: "a",
          playerId: "a",
        }],
        readings: [`{0} ${id} {1}`],
        constraints: [{ type: "internal_uniqueness", id: `${id}u`, roleIds: [`${id}b`] }],
      });
    }
    m.addConstraint({ type: "external_uniqueness", id: uniquenessId, roleIds: ["g1a", "g2a"] });
    m.setPreferredIdentifier("b", uniquenessId);
    return m;
  };

  // The uniqueness takes the suffix and b must follow it, not stay on the
  // fact type's own constraint that kept the id: from the base's side, where
  // b is kept, and from the incoming side, where b is added.
  it.each([
    {
      side: "the base's",
      existing: () => identified("c1", []),
      incoming: () => identified("c2", [ring("c1")]),
    },
    {
      side: "an incoming",
      existing: () => withF2(ring("c5")),
      incoming: () => identified("c5", [ring("r")]),
    },
  ])("keeps $side preferred identifier on the uniqueness it named", ({ existing, incoming }) => {
    const merged = mergeKeeping(existing(), incoming());
    const ref = merged.preferredIdentifierOf("b");
    expect(merged.getConstraint(ref!)).toMatchObject({ type: "external_uniqueness" });
  });
});
