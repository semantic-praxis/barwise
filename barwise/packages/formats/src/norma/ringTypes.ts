/**
 * NORMA's ring type vocabulary, read against barwise's (barwise-vc3).
 *
 * The list is NORMA's `RingConstraintTypeValues` in `ORM2Core.xsd`
 * (ormsolutions/NORMA, ORMModel/ObjectModel/ORM2Core.xsd): 27 values. Eight
 * are barwise's eight ring types one for one. Nine combine two of
 * them in one constraint, and map to one barwise ring constraint per part,
 * which states the same thing: a population satisfies the combination
 * exactly when it satisfies each part. The other ten name a property
 * barwise has no ring type for, alone or in a combination, and the import
 * refuses them by name rather than dropping the part it cannot say.
 *
 * One table serves both directions, so the parser and the serializer cannot
 * disagree about a name.
 */

import { RING_TYPES, type RingType } from "@barwise/core";

/** NORMA's name for a barwise ring type: `purely_reflexive` is `PurelyReflexive`. */
const normaName = (type: RingType): string =>
  type.split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");

/**
 * Each NORMA ring type barwise reads, as the barwise ring types it is the
 * conjunction of. The single types are derived from core's list; the
 * combinations, and the refusals below, are written out, so a ring type
 * added to core that NORMA combines (reflexive, strongly intransitive)
 * needs its combinations moved here by hand. A test fails until it is.
 */
const NORMA_RING_TYPES: Readonly<Record<string, readonly [RingType, ...RingType[]]>> = {
  ...Object.fromEntries(RING_TYPES.map((type) => [normaName(type), [type] as const])),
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

/**
 * Each NORMA ring type barwise refuses, with the property it lacks.
 *
 * Reflexive ("whatever plays the relation relates to itself") and strongly
 * intransitive ("no pair is also reachable by a longer chain") have no
 * barwise ring type. Mapping only the rest of a combination would import a
 * weaker constraint than the file states, with nothing saying so.
 */
const REFUSED_NORMA_RING_TYPES: Readonly<Record<string, string>> = {
  Undefined: "NORMA marks it as a model error: the ring has no type",
  Reflexive: "barwise has no reflexive ring type",
  ReflexiveSymmetric: "barwise has no reflexive ring type",
  ReflexiveAntisymmetric: "barwise has no reflexive ring type",
  ReflexiveTransitive: "barwise has no reflexive ring type",
  ReflexiveTransitiveAntisymmetric: "barwise has no reflexive ring type",
  StronglyIntransitive: "barwise has no strongly intransitive ring type",
  AcyclicStronglyIntransitive: "barwise has no strongly intransitive ring type",
  SymmetricStronglyIntransitive: "barwise has no strongly intransitive ring type",
  AsymmetricStronglyIntransitive: "barwise has no strongly intransitive ring type",
};

/**
 * The key both tables are looked up by. The parser has always accepted any
 * case and ignored underscores and spaces, so `purely_reflexive` still
 * reads as `PurelyReflexive`.
 */
const fold = (name: string): string => name.toLowerCase().replace(/[_\s]/g, "");

const BY_FOLDED = new Map(
  Object.entries(NORMA_RING_TYPES).map(([name, types]) => [fold(name), types]),
);
const REFUSED_BY_FOLDED = new Map(
  Object.entries(REFUSED_NORMA_RING_TYPES).map(([name, reason]) => [fold(name), { name, reason }]),
);

/**
 * The barwise ring types a NORMA `Type` attribute states, in NORMA's order.
 *
 * Throws on a type barwise cannot state, naming the reason, and on a value
 * outside NORMA's vocabulary: rejecting rather than coercing, since
 * rewriting an unknown type to "irreflexive" changed the model's meaning
 * with nothing reporting it (barwise-869). The import format wraps either
 * into a NormaImportError.
 */
export function ringTypesFromNorma(raw: string): readonly [RingType, ...RingType[]] {
  const key = fold(raw);
  const types = BY_FOLDED.get(key);
  if (types !== undefined) return types;
  const refused = REFUSED_BY_FOLDED.get(key);
  if (refused !== undefined) {
    throw new Error(
      `Ring constraint type "${raw}" in NORMA document cannot be imported: ${refused.reason}.`,
    );
  }
  throw new Error(
    `Unrecognized ring constraint type "${raw}" in NORMA document`
      + ` (expected one of: ${Object.keys(NORMA_RING_TYPES).join(", ")}).`,
  );
}

/**
 * The NORMA `Type` attribute for one ring constraint's barwise types: the
 * name whose parts are exactly these, in any order.
 *
 * The writer builds one NORMA ring per barwise ring, so it only ever asks
 * for a single type; a combination arrives from a parsed document written
 * back out.
 */
export function ringTypesToNorma(types: readonly [RingType, ...RingType[]]): string {
  const wanted = [...new Set(types)].sort().join(",");
  for (const [name, parts] of Object.entries(NORMA_RING_TYPES)) {
    if ([...parts].sort().join(",") === wanted) return name;
  }
  throw new Error(`No NORMA ring type combines ${types.join(", ")}.`);
}
