/**
 * A seeded fast-check arbitrary over structurally valid `OrmModel`s.
 *
 * Split in two halves on purpose (docs/specs/core-model-laws.spec.md, WS1):
 *
 *  1. **Generation** produces plain element *configs* -- the same
 *     `ObjectTypeConfig`, `FactTypeConfig`, `SubtypeFactConfig`,
 *     `ObjectifiedFactTypeConfig`, `PopulationConfig`, `Definition` and
 *     `DiagramLayout` values a caller would hand to the model.
 *  2. **Construction** (`buildModel`) feeds those configs into an
 *     `OrmModel` through its `add*` methods and nothing else.
 *
 * The seam is what makes the sealed-record builder in
 * `core-branching-load.spec.md` a one-function change here: retarget
 * `buildModel`, leave generation alone.
 *
 * Generation goes through a raw parameter record which a pure function
 * (`toPlan`) turns into a consistent plan. fast-check shrinks the raw
 * record, so a failing model shrinks toward fewer, smaller elements
 * without ever passing through an inconsistent intermediate: ids and
 * names are derived from positions, never generated, so a role can only
 * reference a player that exists and two object types can never collide
 * on a name.
 *
 * **Structural validity is by construction, not by filter.** Every
 * choice that `structuralRules` would report is made unreachable here:
 * every identification edge runs from a higher-indexed entity to a lower
 * one -- a subtype to its supertype, and an objectifying type to each
 * entity player of the fact type it objectifies -- so the identification
 * graph cannot cycle; an objectification target is used at most once;
 * and a binary fact type always carries two readings. The
 * laws assert the result rather than trusting this comment.
 *
 * **Serializer conflations are avoided, not normalised away**, except
 * the four the spec names (see `normalise.ts`). The generator never
 * emits `isPreferred: false`, `modality: "alethic"`, `isFormal: false`,
 * an empty `ranges` array or an inclusive `minInclusive: true`, because
 * each of those reads back as absent and would make the round-trip law
 * fail on a conflation nobody decided to allow. Adding one to the
 * generator is how you find out whether it should be normalised or
 * fixed in the serializer.
 */

import fc from "fast-check";
import {
  type Constraint,
  CONSTRAINT_TYPES,
  type ExternalConstraint,
  isExternalConstraint,
  isInternalConstraint,
  type RingType,
  type ValueComparisonOperator,
} from "../../src/model/Constraint.js";
import type { Definition } from "../../src/model/Definition.js";
import type { DiagramLayout } from "../../src/model/DiagramLayout.js";
import type { DerivationKind, DerivationRule, FactTypeConfig } from "../../src/model/FactType.js";
import { storePreferredFlags } from "../../src/model/identification.js";
import { populationIdBase, suffixed } from "../../src/model/idRules.js";
import type { ObjectifiedFactTypeConfig } from "../../src/model/ObjectifiedFactType.js";
import type {
  CardinalityRange,
  ConceptualDataTypeName,
  DataTypeDef,
  ObjectTypeConfig,
  ValueConstraintDef,
  ValueRange,
} from "../../src/model/ObjectType.js";
import { OrmModel, type OrmModelConfig } from "../../src/model/OrmModel.js";
import type { FactInstanceConfig, PopulationConfig } from "../../src/model/Population.js";
import type { RoleConfig } from "../../src/model/Role.js";
import type { SubtypeFactConfig } from "../../src/model/SubtypeFact.js";
import { remapIds } from "../../src/rename/remapIds.js";
import { replayInto40 } from "../../src/serialization/replay.js";
import {
  type FlaggedSubtypeFact,
  subtypeConstraintsFromFlags,
} from "../../src/serialization/subtypeFlags.js";

/**
 * The seed every law runs at, and the number of models each generates.
 *
 * Fixed so the verdict is the same on every machine and every run: a
 * property that passes here passes in CI, and a failure reproduces from
 * this one number. Lower `RUNS` only on a measured CI regression
 * (docs/specs/core-model-laws.spec.md, Open decisions).
 */
export const SEED = 20260907;
export const RUNS = 250;

// ---------------------------------------------------------------------------
// Bounded vocabularies
// ---------------------------------------------------------------------------

/**
 * Free text comes from a fixed word list rather than `fc.string()`. The
 * laws are about structure, and a shrunk counterexample printed with
 * readable words is one a human can act on; random printable ASCII in
 * twenty fields is not. The empty string is a member of the *note*
 * alphabet only, because an empty note is one of the four conflations
 * the round-trip normaliser covers -- omit it and that rule goes dead.
 */
const WORDS = ["alpha", "beta", "gamma", "delta", "epsilon"] as const;

const arbWord = fc.constantFrom(...WORDS);
const arbOptionalWord = fc.option(arbWord, { nil: null });
const arbNote = fc.option(fc.constantFrom("", ...WORDS), { nil: null });
const arbValue = fc.constantFrom("v1", "v2", "v3");
const arbBound = fc.constantFrom("1", "5", "10");

const DATA_TYPE_NAMES: readonly ConceptualDataTypeName[] = [
  "text",
  "integer",
  "decimal",
  "boolean",
  "date",
];

const RING_TYPE_PICKS: readonly RingType[] = [
  "irreflexive",
  "asymmetric",
  "antisymmetric",
  "acyclic",
  "symmetric",
  "transitive",
  "intransitive",
  "purely_reflexive",
];

const COMPARISON_OPERATORS: readonly ValueComparisonOperator[] = [
  "<",
  "<=",
  "=",
  "<>",
  ">=",
  ">",
];

/**
 * Constraint kinds are drawn uniformly from the union's own runtime
 * list, not from a copy: a kind added to `Constraint` starts appearing
 * here immediately, and the coverage law fails until this module knows
 * how to build one.
 */
type ConstraintKind = Constraint["type"];

// ---------------------------------------------------------------------------
// The raw parameter record (what fast-check generates and shrinks)
// ---------------------------------------------------------------------------

interface RawRange {
  readonly min: string | null;
  readonly max: string | null;
  readonly minExclusive: boolean;
  readonly maxExclusive: boolean;
}

interface RawObjectType {
  readonly entity: boolean;
  readonly independent: boolean;
  readonly definition: string | null;
  /**
   * Drawn and not used: a 4.0 model states a shadow by its id's alias, not a
   * field (iri-identity 6d). Kept so every other draw, and so each law's
   * seeded corpus, stays what it was.
   */
  readonly sourceContext: string | null;
  readonly note: string | null;
  readonly values: readonly string[] | null;
  readonly range: RawRange | null;
  readonly dataType: {
    readonly name: ConceptualDataTypeName;
    readonly length: number | null;
    readonly scale: number | null;
  } | null;
  readonly aliases: readonly string[];
  readonly defaultValue: string | null;
  readonly cardinality: { readonly min: number; readonly span: number | null; } | null;
}

interface RawDerivation {
  readonly kind: DerivationKind;
  /** `null` omits storage; "default" writes the value the serializer drops. */
  readonly storage: "default" | "stored" | null;
  readonly isFormal: boolean;
}

interface RawFactType {
  readonly arity: number;
  readonly playerPicks: readonly number[];
  /** Force roles 0 and 1 to share a player, so a ring constraint is legal. */
  readonly reflexive: boolean;
  readonly extraReading: boolean;
  readonly definition: string | null;
  readonly note: string | null;
  readonly derivation: RawDerivation | null;
}

interface RawConstraint {
  readonly kind: ConstraintKind;
  readonly ownerPick: number;
  readonly rolePicks: readonly number[];
  readonly factTypePick: number;
  readonly flag: boolean;
  readonly deontic: boolean;
  readonly min: number;
  readonly maxSpan: number | null;
  readonly ringType: RingType;
  readonly operator: ValueComparisonOperator;
  readonly values: readonly string[];
  readonly range: RawRange | null;
}

interface RawSubtypeFact {
  readonly pickA: number;
  readonly pickB: number;
  readonly providesIdentification: boolean;
  readonly isExclusive: boolean;
  readonly isExhaustive: boolean;
  readonly definingRule: RawDerivation | null;
}

interface RawObjectified {
  readonly factTypePick: number;
  readonly objectTypePick: number;
}

interface RawPopulation {
  readonly factTypePick: number;
  readonly sample: boolean;
  readonly description: string | null;
  readonly instances: readonly (readonly string[])[];
}

interface RawDiagram {
  readonly withElements: boolean;
  readonly positionPicks: readonly (readonly [number, number])[];
  readonly orientationPicks: readonly boolean[];
}

interface RawModel {
  readonly domainContext: string | null;
  readonly note: string | null;
  readonly objectTypes: readonly RawObjectType[];
  readonly factTypes: readonly RawFactType[];
  readonly constraints: readonly RawConstraint[];
  readonly preferredIdentifier: boolean;
  readonly subtypeFacts: readonly RawSubtypeFact[];
  readonly objectified: readonly RawObjectified[];
  readonly populations: readonly RawPopulation[];
  readonly definitions: readonly { readonly word: string; readonly context: string | null; }[];
  readonly diagrams: readonly RawDiagram[];
}

const arbRange: fc.Arbitrary<RawRange> = fc
  .record({
    min: fc.option(arbBound, { nil: null }),
    max: fc.option(arbBound, { nil: null }),
    minExclusive: fc.boolean(),
    maxExclusive: fc.boolean(),
  })
  // The schema requires at least one bound; an unbounded range is not a
  // range. Defaulting the lower bound keeps the shrinker from producing
  // a value the model would reject.
  .map((r) => (r.min === null && r.max === null ? { ...r, min: "1" } : r));

const arbDerivation: fc.Arbitrary<RawDerivation> = fc.record({
  kind: fc.constantFrom<DerivationKind>("derived", "semiderived"),
  storage: fc.constantFrom<"default" | "stored" | null>("default", "stored", null),
  // Never false: the serializer omits a false `is_formal`, which is a
  // conflation the spec did not name and the law must not absorb.
  isFormal: fc.constant(true),
});

const arbRawObjectType: fc.Arbitrary<RawObjectType> = fc.record({
  // Weighted toward entity: a composite key needs a fact type with two
  // or more ENTITY players, and a fair coin over five object types
  // reached that in 12 of 250 models (barwise-968).
  entity: fc.oneof(
    { arbitrary: fc.constant(true), weight: 2 },
    { arbitrary: fc.constant(false), weight: 1 },
  ),
  independent: fc.boolean(),
  definition: arbOptionalWord,
  sourceContext: arbOptionalWord,
  note: arbNote,
  values: fc.option(fc.uniqueArray(arbValue, { minLength: 1, maxLength: 3 }), { nil: null }),
  range: fc.option(arbRange, { nil: null }),
  dataType: fc.option(
    fc.record({
      name: fc.constantFrom(...DATA_TYPE_NAMES),
      length: fc.option(fc.integer({ min: 1, max: 64 }), { nil: null }),
      scale: fc.option(fc.integer({ min: 0, max: 4 }), { nil: null }),
    }),
    { nil: null },
  ),
  aliases: fc.uniqueArray(arbWord, { maxLength: 2 }),
  defaultValue: fc.option(arbValue, { nil: null }),
  cardinality: fc.option(
    fc.record({
      min: fc.integer({ min: 0, max: 3 }),
      span: fc.option(fc.integer({ min: 0, max: 5 }), { nil: null }),
    }),
    { nil: null },
  ),
});

const arbRawFactType: fc.Arbitrary<RawFactType> = fc.record({
  arity: fc.constantFrom(1, 2, 3),
  playerPicks: fc.array(fc.nat({ max: 20 }), { minLength: 3, maxLength: 3 }),
  reflexive: fc.boolean(),
  extraReading: fc.boolean(),
  definition: arbOptionalWord,
  note: arbNote,
  derivation: fc.option(arbDerivation, { nil: null }),
});

const arbRawConstraint: fc.Arbitrary<RawConstraint> = fc.record({
  kind: fc.constantFrom(...CONSTRAINT_TYPES),
  ownerPick: fc.nat({ max: 20 }),
  rolePicks: fc.array(fc.nat({ max: 20 }), { minLength: 4, maxLength: 4 }),
  factTypePick: fc.nat({ max: 20 }),
  flag: fc.boolean(),
  deontic: fc.boolean(),
  min: fc.integer({ min: 0, max: 3 }),
  maxSpan: fc.option(fc.integer({ min: 0, max: 4 }), { nil: null }),
  ringType: fc.constantFrom(...RING_TYPE_PICKS),
  operator: fc.constantFrom(...COMPARISON_OPERATORS),
  values: fc.uniqueArray(arbValue, { minLength: 1, maxLength: 3 }),
  range: fc.option(arbRange, { nil: null }),
});

const arbRawModel: fc.Arbitrary<RawModel> = fc.record({
  domainContext: arbOptionalWord,
  note: arbNote,
  objectTypes: fc.array(arbRawObjectType, { minLength: 2, maxLength: 5 }),
  factTypes: fc.array(arbRawFactType, { minLength: 1, maxLength: 4 }),
  constraints: fc.array(arbRawConstraint, { maxLength: 5 }),
  preferredIdentifier: fc.boolean(),
  subtypeFacts: fc.array(
    fc.record({
      pickA: fc.nat({ max: 20 }),
      pickB: fc.nat({ max: 20 }),
      providesIdentification: fc.boolean(),
      isExclusive: fc.boolean(),
      isExhaustive: fc.boolean(),
      definingRule: fc.option(arbDerivation, { nil: null }),
    }),
    { maxLength: 3 },
  ),
  objectified: fc.array(
    fc.record({ factTypePick: fc.nat({ max: 20 }), objectTypePick: fc.nat({ max: 20 }) }),
    { maxLength: 2 },
  ),
  populations: fc.array(
    fc.record({
      factTypePick: fc.nat({ max: 20 }),
      sample: fc.boolean(),
      description: arbOptionalWord,
      instances: fc.array(fc.array(arbValue, { minLength: 3, maxLength: 3 }), { maxLength: 3 }),
    }),
    { maxLength: 2 },
  ),
  definitions: fc.array(fc.record({ word: arbWord, context: arbOptionalWord }), { maxLength: 3 }),
  diagrams: fc.array(
    fc.record({
      withElements: fc.boolean(),
      positionPicks: fc.array(
        fc.tuple(fc.integer({ min: 0, max: 500 }), fc.integer({ min: 0, max: 500 })),
        { maxLength: 4 },
      ),
      orientationPicks: fc.array(fc.boolean(), { maxLength: 3 }),
    }),
    { maxLength: 2 },
  ),
});

// ---------------------------------------------------------------------------
// The plan: element configs, ready for the model's add* methods
// ---------------------------------------------------------------------------

/**
 * Every element of a model as the config that constructs it. This is the
 * generation half's output and the construction half's input; nothing
 * else passes between them.
 */
export interface ModelPlan {
  readonly model: OrmModelConfig;
  readonly objectTypes: readonly ObjectTypeConfig[];
  readonly factTypes: readonly FactTypeConfig[];
  /** Constraints across fact types, which the model holds (orm-format-3 WS3c). */
  readonly constraints: readonly ExternalConstraint[];
  /**
   * The uniquenesses a 2.0 file would flag `is_preferred`, by id; `buildModel`
   * places each on the entity it identifies (orm-format-3 WS4b).
   */
  readonly preferredFlags: readonly string[];
  readonly subtypeFacts: readonly SubtypeFactConfig[];
  readonly objectifiedFactTypes: readonly ObjectifiedFactTypeConfig[];
  readonly populations: readonly PopulationConfig[];
  readonly definitions: readonly Definition[];
  readonly diagramLayouts: readonly DiagramLayout[];
}

/** Pick an element of a non-empty array by an unbounded raw index. */
function pick<T>(items: readonly T[], at: number): T {
  return items[at % items.length]!;
}

function toValueRange(raw: RawRange): ValueRange {
  // Only the non-default half of each flag is emitted: the serializer
  // writes `min_inclusive` only when it is false, so a generated `true`
  // would read back as absent and fail the round trip on a conflation
  // the spec does not name.
  return {
    ...(raw.min !== null ? { min: raw.min } : {}),
    ...(raw.max !== null ? { max: raw.max } : {}),
    ...(raw.minExclusive ? { minInclusive: false } : {}),
    ...(raw.maxExclusive ? { maxInclusive: false } : {}),
  };
}

function toValueConstraint(
  values: readonly string[] | null,
  range: RawRange | null,
): ValueConstraintDef | undefined {
  if (values === null && range === null) return undefined;
  return {
    values: values ?? [],
    // An empty `ranges` array is another unnamed conflation, so ranges is
    // either absent or non-empty.
    ...(range !== null ? { ranges: [toValueRange(range)] } : {}),
  };
}

function toDataType(raw: RawObjectType["dataType"]): DataTypeDef | undefined {
  if (raw === null) return undefined;
  return {
    name: raw.name,
    ...(raw.length !== null ? { length: raw.length } : {}),
    ...(raw.scale !== null ? { scale: raw.scale } : {}),
  };
}

function toCardinality(raw: RawObjectType["cardinality"]): CardinalityRange | undefined {
  if (raw === null) return undefined;
  return { min: raw.min, max: raw.span === null ? "unbounded" : raw.min + raw.span };
}

function toDerivation(raw: RawDerivation | null, expression: string): DerivationRule | undefined {
  if (raw === null) return undefined;
  return {
    kind: raw.kind,
    ...(raw.storage === null
      ? {}
      : { storage: raw.storage === "stored" ? "derived_and_stored" : "derive_on_request" }),
    expression,
    ...(raw.isFormal ? { isFormal: true } : {}),
  };
}

function toObjectTypes(raws: readonly RawObjectType[]): ObjectTypeConfig[] {
  return raws.map((raw, i) => {
    const kind = raw.entity ? "entity" : "value";
    return {
      id: `ot${i}`,
      name: `T${i}`,
      kind,
      // A value type must not carry a reference mode, and an entity type
      // must; both are constructor invariants, not generator choices.
      ...(raw.entity ? { referenceMode: `t${i}_id` } : {}),
      ...(raw.definition !== null ? { definition: raw.definition } : {}),
      ...(raw.note !== null ? { note: raw.note } : {}),
      // Value-only fields go on value types only: core refuses them on an
      // entity (barwise-5fg). Before that it dropped them, so this generator
      // handed entities fields that vanished at construction -- and the
      // serialization law, comparing a built model with its round trip,
      // could not see the loss, because both sides had already lost them.
      ...(!raw.entity && toValueConstraint(raw.values, raw.range) !== undefined
        ? { valueConstraint: toValueConstraint(raw.values, raw.range) }
        : {}),
      ...(!raw.entity && toDataType(raw.dataType) !== undefined
        ? { dataType: toDataType(raw.dataType) }
        : {}),
      ...(raw.aliases.length > 0 ? { aliases: [...raw.aliases] } : {}),
      independent: raw.independent,
      ...(!raw.entity && raw.defaultValue !== null ? { defaultValue: raw.defaultValue } : {}),
      ...(toCardinality(raw.cardinality) !== undefined
        ? { cardinality: toCardinality(raw.cardinality) }
        : {}),
    } satisfies ObjectTypeConfig;
  });
}

/** Roles and readings for one fact type; constraints are attached later. */
interface FactTypeSkeleton {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly RoleConfig[];
  readonly readings: readonly string[];
  readonly definition?: string;
  readonly note?: string;
  readonly derivation?: DerivationRule;
}

function toFactTypeSkeletons(
  raws: readonly RawFactType[],
  objectTypes: readonly ObjectTypeConfig[],
): FactTypeSkeleton[] {
  return raws.map((raw, j) => {
    const roles: RoleConfig[] = [];
    for (let k = 0; k < raw.arity; k++) {
      const player = raw.reflexive && k === 1
        ? pick(objectTypes, raw.playerPicks[0]!)
        : pick(objectTypes, raw.playerPicks[k]!);
      roles.push({ id: `ft${j}.r${k}`, name: `plays${k}`, playerId: player.id! });
    }

    // A binary fact type with one reading is a structural warning, so
    // arity two always gets its inverse.
    const readings: string[] = [readingTemplate(raw.arity, j, false)];
    if (raw.arity === 2 || raw.extraReading) {
      readings.push(readingTemplate(raw.arity, j, true));
    }

    const derivation = toDerivation(raw.derivation, `every F${j} ${pick(WORDS, j)}`);
    return {
      id: `ft${j}`,
      name: `F${j}`,
      roles,
      readings,
      ...(raw.definition !== null ? { definition: raw.definition } : {}),
      ...(raw.note !== null ? { note: raw.note } : {}),
      ...(derivation !== undefined ? { derivation } : {}),
    };
  });
}

/** A reading whose placeholders cover every role exactly once. */
function readingTemplate(arity: number, index: number, inverse: boolean): string {
  const verb = pick(WORDS, index + (inverse ? 1 : 0));
  if (arity === 1) return inverse ? `{0} is ${verb}` : `{0} ${verb}`;
  if (arity === 2) return inverse ? `{1} is ${verb} by {0}` : `{0} ${verb} {1}`;
  return inverse ? `{2} is ${verb} of {0} and {1}` : `{0} ${verb} {1} with {2}`;
}

/**
 * Turn a raw constraint into a well-formed one, or drop it.
 *
 * Dropping is the whole strategy: a raw draw names a kind, and the kinds
 * with preconditions (a ring needs two roles sharing a player, a
 * cardinality needs a unary fact type, the spanning kinds need two fact
 * types) return null when the drawn model cannot host them. The
 * alternative -- repairing the draw -- silently converts one kind into
 * another and makes the coverage assertions meaningless.
 */
function toConstraint(
  raw: RawConstraint,
  skeletons: readonly FactTypeSkeleton[],
  index: number,
): { ownerIndex: number; constraint: Constraint; flagged?: boolean; } | null {
  const ownerIndex = raw.ownerPick % skeletons.length;
  const owner = skeletons[ownerIndex]!;
  const roles = owner.roles;
  const id = `c${index}`;
  const modality = raw.deontic ? ({ modality: "deontic" } as const) : {};
  const roleAt = (n: number): string => pick(roles, raw.rolePicks[n]!).id!;

  /** A role from a fact type other than the owner, for spanning kinds. */
  const otherFactType = skeletons.length > 1
    ? skeletons[(ownerIndex + 1 + (raw.factTypePick % (skeletons.length - 1))) % skeletons.length]!
    : null;

  switch (raw.kind) {
    case "internal_uniqueness": {
      const ids = [...new Set([roleAt(0), roleAt(1)])];
      return {
        ownerIndex,
        constraint: {
          type: "internal_uniqueness",
          id,
          roleIds: ids,
          ...modality,
        },
        // A 2.0 `is_preferred` flag, placed when the model is built.
        ...(raw.flag ? { flagged: true } : {}),
      };
    }
    case "mandatory":
      return { ownerIndex, constraint: { type: "mandatory", id, roleId: roleAt(0), ...modality } };
    case "value_constraint":
      return {
        ownerIndex,
        constraint: {
          type: "value_constraint",
          id,
          ...(raw.flag ? { roleId: roleAt(0) } : {}),
          values: [...raw.values],
          ...(raw.range !== null ? { ranges: [toValueRange(raw.range)] } : {}),
          ...modality,
        },
      };
    case "frequency": {
      const ids = [...new Set([roleAt(0), roleAt(1)])];
      // A frequency of zero occurrences is not a frequency: the schema
      // requires min >= 1, so the raw draw is lifted rather than dropped.
      const min = Math.max(1, raw.min);
      return {
        ownerIndex,
        constraint: {
          type: "frequency",
          id,
          roleIds: ids,
          min,
          max: raw.maxSpan === null ? "unbounded" : min + raw.maxSpan,
          ...modality,
        },
      };
    }
    case "ring": {
      // A ring constraint relates two roles of one fact type played by
      // the same object type; only a reflexive draw can supply that.
      const pair = reflexivePair(owner);
      if (!pair) return null;
      return {
        ownerIndex,
        constraint: {
          type: "ring",
          id,
          roleId1: pair[0],
          roleId2: pair[1],
          ringType: raw.ringType,
          ...modality,
        },
      };
    }
    case "value_comparison": {
      if (roles.length < 2) return null;
      return {
        ownerIndex,
        constraint: {
          type: "value_comparison",
          id,
          roleId1: roles[0]!.id!,
          roleId2: roles[1]!.id!,
          operator: raw.operator,
          ...modality,
        },
      };
    }
    case "cardinality": {
      if (roles.length !== 1) return null;
      return {
        ownerIndex,
        constraint: {
          type: "cardinality",
          id,
          roleId: roles[0]!.id!,
          min: raw.min,
          max: raw.maxSpan === null ? "unbounded" : raw.min + raw.maxSpan,
          ...modality,
        },
      };
    }
    case "external_uniqueness": {
      // An external uniqueness needs a join key the generator can infer:
      // one player in an unconstrained role of each fact type. A blind
      // pick reached that only by luck of the seeded stream, which every
      // added constraint kind reshuffles (join-ring-constraint WS1), so
      // look for a keyed pair first and fall back to the blind one.
      const keyed = keyedPair(skeletons, ownerIndex, raw.factTypePick);
      if (keyed) {
        return { ownerIndex, constraint: { type: raw.kind, id, roleIds: keyed, ...modality } };
      }
      if (!otherFactType) return null;
      const roleIds = [roles[0]!.id!, otherFactType.roles[0]!.id!];
      return { ownerIndex, constraint: { type: raw.kind, id, roleIds, ...modality } };
    }
    case "disjunctive_mandatory":
    case "exclusion":
    case "exclusive_or": {
      // Spanning kinds: two roles from two different fact types, which
      // is what keeps external uniqueness off the all-local diagnostic
      // and the other three above their two-role minimum.
      if (!otherFactType) return null;
      const roleIds = [roles[0]!.id!, otherFactType.roles[0]!.id!];
      return { ownerIndex, constraint: { type: raw.kind, id, roleIds, ...modality } };
    }
    case "subset":
    case "equality": {
      if (!otherFactType) return null;
      const left = [roles[0]!.id!];
      const right = [otherFactType.roles[0]!.id!];
      return {
        ownerIndex,
        constraint: raw.kind === "subset"
          ? { type: "subset", id, subsetRoleIds: left, supersetRoleIds: right, ...modality }
          : { type: "equality", id, roleIds1: left, roleIds2: right, ...modality },
      };
    }
    case "join_subset":
    case "join_equality":
    case "join_exclusion": {
      // Two operands that project comparable tuples by different paths.
      // One path taken twice made a join exclusion that any populated
      // tuple violates, and a join subset or equality that nothing can
      // (barwise-1014).
      const operands = twoComparableOperands(skeletons);
      if (!operands) return null;
      if (raw.kind === "join_subset") {
        const [subset, superset] = operands;
        return {
          ownerIndex,
          constraint: { type: "join_subset", id, subset, superset, ...modality },
        };
      }
      return {
        ownerIndex,
        constraint: { type: raw.kind, id, operands: [...operands], ...modality },
      };
    }
    case "join_ring": {
      // A ring needs both projected ends played by one type, so the hop
      // is a reflexive pair, taken twice: a self-join projecting [0, 2],
      // the two-hop shape the one-hop warning must not fire on.
      for (const skeleton of skeletons) {
        const pair = reflexivePair(skeleton);
        if (!pair) continue;
        const root = skeleton.roles.find((r) => r.id === pair[0])!.playerId;
        const step = { entry: pair[0], exit: pair[1] };
        return {
          ownerIndex,
          constraint: {
            type: "join_ring",
            id,
            operand: { path: { root, steps: [step, step] }, projection: [0, 2] },
            ringType: raw.ringType,
            ...modality,
          },
        };
      }
      return null;
    }
  }
}

/**
 * A constrained role of the owner and of another binary fact type whose
 * other roles share a player that neither constrained role has: the
 * standard external uniqueness pattern `inferExternalUniquenessJoin` reads.
 */
function keyedPair(
  skeletons: readonly FactTypeSkeleton[],
  ownerIndex: number,
  start: number,
): string[] | null {
  const owner = skeletons[ownerIndex]!;
  if (owner.roles.length !== 2) return null;
  // From the draw's own fact-type pick, so two draws on one model need not
  // name the same pair.
  for (let n = 0; n < skeletons.length; n++) {
    const i = (start + n) % skeletons.length;
    const other = skeletons[i]!;
    if (i === ownerIndex || other.roles.length !== 2) continue;
    for (const [c1, k1] of [[0, 1], [1, 0]] as const) {
      for (const [c2, k2] of [[0, 1], [1, 0]] as const) {
        const key = owner.roles[k1]!.playerId;
        if (
          other.roles[k2]!.playerId === key
          && owner.roles[c1]!.playerId !== key
          && other.roles[c2]!.playerId !== key
        ) {
          return [owner.roles[c1]!.id!, other.roles[c2]!.id!];
        }
      }
    }
  }
  return null;
}

/** Two roles of one fact type sharing a player, if the skeleton has them. */
function reflexivePair(skeleton: FactTypeSkeleton): [string, string] | null {
  for (let a = 0; a < skeleton.roles.length; a++) {
    for (let b = a + 1; b < skeleton.roles.length; b++) {
      if (skeleton.roles[a]!.playerId === skeleton.roles[b]!.playerId) {
        return [skeleton.roles[a]!.id!, skeleton.roles[b]!.id!];
      }
    }
  }
  return null;
}

type JoinOperandDraw = {
  readonly path: { readonly root: string; readonly steps: { entry: string; exit: string; }[]; };
  readonly projection: number[];
};

/**
 * Two one-step operands rooted at one type that project the same column
 * types by different paths, so a join constraint over them can hold and
 * can fail: the first two fact types whose first two roles share their
 * players (A r B and A s B), or else one fact type with two roles of one
 * player read both ways (A r A as [0, 1] and as [1, 0]). Null when the
 * model has neither, and the draw builds no join constraint.
 */
function twoComparableOperands(
  skeletons: readonly FactTypeSkeleton[],
): readonly [JoinOperandDraw, JoinOperandDraw] | null {
  const binaries = skeletons.filter((s) => s.roles.length >= 2);
  const operand = (s: FactTypeSkeleton, projection: number[]): JoinOperandDraw => ({
    path: {
      root: s.roles[0]!.playerId,
      steps: [{ entry: s.roles[0]!.id!, exit: s.roles[1]!.id! }],
    },
    projection,
  });
  for (const [i, a] of binaries.entries()) {
    const b = binaries.slice(i + 1).find((other) =>
      other.roles[0]!.playerId === a.roles[0]!.playerId
      && other.roles[1]!.playerId === a.roles[1]!.playerId
    );
    if (b) return [operand(a, [0, 1]), operand(b, [0, 1])];
  }
  for (const skeleton of skeletons) {
    const pair = reflexivePair(skeleton);
    if (!pair) continue;
    const root = skeleton.roles.find((r) => r.id === pair[0])!.playerId;
    const path = { root, steps: [{ entry: pair[0], exit: pair[1] }] };
    return [{ path, projection: [0, 1] }, { path, projection: [1, 0] }];
  }
  return null;
}

/**
 * The subtype facts, and the constraints over them their raw flags state.
 * The flags are drawn as a 2.0 file states them and converted by step 3
 * (orm-format-3 WS4b), so every generated subtype constraint is one a 2.0
 * file can hold, and the 2.0 round trip is lossless over them.
 */
function toSubtypeFacts(
  raws: readonly RawSubtypeFact[],
  objectTypes: readonly ObjectTypeConfig[],
): { configs: SubtypeFactConfig[]; constraints: ExternalConstraint[]; } {
  const entities = objectTypes.filter((ot) => ot.kind === "entity");
  if (entities.length < 2) return { configs: [], constraints: [] };

  const out: SubtypeFactConfig[] = [];
  const flagged: FlaggedSubtypeFact[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of raws.entries()) {
    const a = raw.pickA % entities.length;
    const b = raw.pickB % entities.length;
    if (a === b) continue;
    // The edge always runs from the higher index to the lower one, so
    // the hierarchy is a DAG by construction and never trips the cycle
    // rule; the pair set deduplicates what addSubtypeFact would reject.
    const sub = entities[Math.max(a, b)]!;
    const sup = entities[Math.min(a, b)]!;
    const key = `${sub.id}->${sup.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const definingRule = toDerivation(raw.definingRule, `each ${sub.name} ${pick(WORDS, i)}`);
    out.push({
      id: `sf${i}`,
      subtypeId: sub.id!,
      supertypeId: sup.id!,
      providesIdentification: raw.providesIdentification,
      ...(definingRule !== undefined ? { definingRule } : {}),
    });
    flagged.push({
      id: `sf${i}`,
      supertype: sup.id!,
      is_exclusive: raw.isExclusive,
      is_exhaustive: raw.isExhaustive,
    });
  }
  return { configs: out, constraints: subtypeConstraintsFromFlags(flagged) };
}

function toObjectified(
  raws: readonly RawObjectified[],
  objectTypes: readonly ObjectTypeConfig[],
  skeletons: readonly FactTypeSkeleton[],
  subtypeFacts: readonly SubtypeFactConfig[],
): ObjectifiedFactTypeConfig[] {
  const entities = objectTypes.filter((ot) => ot.kind === "entity");
  if (entities.length === 0) return [];

  const entityIds = new Set(entities.map((ot) => ot.id!));

  // An objectifying entity is identified by the fact type it objectifies,
  // so it depends on every entity player of that fact type -- the same
  // kind of edge an identifying subtype fact makes to its supertype, and
  // together they are what `structural/identification-cycle` forbids.
  // Subtype edges are a DAG already (higher index to lower, above), but
  // adding objectification edges to them is not: picking any entity for
  // any fact type produced a cycle in 57 of 250 sampled models, 55 of
  // them an entity objectifying a fact type it plays a role in.
  //
  // The check is incremental rather than a rule about indices. An index
  // rule -- objectifier above every player -- is also acyclic, and it
  // cost the mapper law's composite-foreign-key coverage: a composite
  // key needs a fact type with two entity players, and few entities sit
  // above two others. Rejecting only the edges that actually close a
  // cycle keeps every shape the rule permits.
  const edges = new Map<string, string[]>();
  for (const sf of subtypeFacts) {
    if (!sf.providesIdentification) continue;
    edges.set(sf.subtypeId, [...(edges.get(sf.subtypeId) ?? []), sf.supertypeId]);
  }
  const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (edges.get(from) ?? []).some((next) => reaches(next, target, seen));
  };

  const out: ObjectifiedFactTypeConfig[] = [];
  const usedFactTypes = new Set<string>();
  const usedObjectTypes = new Set<string>();
  // Prefer a fact type with two or more entity players. That is what
  // makes the objectified type's primary key composite, and a composite
  // key is what a composite FOREIGN key needs to point at. Picking
  // uniformly reached the shape in 12 of 250 models and produced a
  // composite foreign key in 5, so the law's coverage assertion below it
  // was one seed change from vacuous (barwise-968).
  const multiEntity = skeletons.filter(
    (s) => s.roles.filter((r) => entityIds.has(r.playerId)).length >= 2,
  );
  const candidates = multiEntity.length > 0 ? multiEntity : skeletons;

  for (const [i, raw] of raws.entries()) {
    const ft = pick(candidates, raw.factTypePick);
    const ot = pick(entities, raw.objectTypePick);
    if (usedFactTypes.has(ft.id) || usedObjectTypes.has(ot.id!)) continue;

    const players = ft.roles
      .map((role) => role.playerId)
      .filter((id) => entityIds.has(id));
    // A new edge ot -> player closes a cycle exactly when the player
    // already reaches ot.
    if (players.some((player) => reaches(player, ot.id!))) continue;

    edges.set(ot.id!, [...(edges.get(ot.id!) ?? []), ...players]);
    usedFactTypes.add(ft.id);
    usedObjectTypes.add(ot.id!);
    out.push({ id: `oft${i}`, factTypeId: ft.id, objectTypeId: ot.id! });
  }
  return out;
}

function toPopulations(
  raws: readonly RawPopulation[],
  skeletons: readonly FactTypeSkeleton[],
): PopulationConfig[] {
  return raws.map((raw, i) => {
    const ft = pick(skeletons, raw.factTypePick);
    const instances: FactInstanceConfig[] = raw.instances.map((values, k) => {
      const roleValues: Record<string, string> = {};
      for (const [r, role] of ft.roles.entries()) {
        roleValues[role.id!] = values[r] ?? "v1";
      }
      return { id: `pop.${i}.${k}`, roleValues };
    });
    return {
      id: `pop.${i}`,
      factTypeId: ft.id,
      ...(raw.description !== null ? { description: raw.description } : {}),
      sample: raw.sample,
      instances,
    };
  });
}

function toDiagramLayouts(
  raws: readonly RawDiagram[],
  objectTypes: readonly ObjectTypeConfig[],
  skeletons: readonly FactTypeSkeleton[],
): DiagramLayout[] {
  return raws.map((raw, i) => {
    const positions: Record<string, { x: number; y: number; }> = {};
    for (const [k, [x, y]] of raw.positionPicks.entries()) {
      positions[pick(objectTypes, k).id!] = { x, y };
    }
    const orientations: Record<string, "horizontal" | "vertical"> = {};
    for (const [k, horizontal] of raw.orientationPicks.entries()) {
      orientations[pick(skeletons, k).id] = horizontal ? "horizontal" : "vertical";
    }
    return {
      name: `View${i}`,
      ...(raw.withElements ? { elements: objectTypes.map((ot) => ot.id!) } : {}),
      positions,
      orientations,
    };
  });
}

/**
 * Deliberately give one entity-value binary a preferred identifier,
 * when the draw asks for it and the model has such a binary.
 *
 * A shape rather than a coincidence. The pieces -- a binary, an entity
 * on one side, a value type on the other, and an internal uniqueness
 * constraint on that fact type that happens to be marked preferred --
 * co-occurred in 1 of 250 sampled models at the fixed seed, and in 0
 * once the entity/value split was weighted toward entities for the
 * composite-key shapes. A law over "an entity identified by a preferred
 * binary" cannot mean anything at that rate (barwise-967, barwise-968).
 *
 * Returns a new array rather than mutating: `FactTypeConfig.constraints`
 * is `readonly`, and nothing type-checks this directory (barwise-944),
 * so an assignment would have compiled here and nowhere else.
 */
function withPreferredIdentifier(
  raw: RawModel,
  factTypes: readonly FactTypeConfig[],
  objectTypes: readonly ObjectTypeConfig[],
  flagged: Set<string>,
): FactTypeConfig[] {
  const unchanged = [...factTypes];
  if (!raw.preferredIdentifier) return unchanged;
  const kindOf = new Map(objectTypes.map((ot) => [ot.id!, ot.kind]));

  for (const [j, ft] of factTypes.entries()) {
    if (ft.roles.length !== 2) continue;
    const [r1, r2] = ft.roles;
    if (!r1 || !r2) continue;
    const entityRole = kindOf.get(r1.playerId) === "entity" && kindOf.get(r2.playerId) === "value"
      ? r1
      : kindOf.get(r2.playerId) === "entity" && kindOf.get(r1.playerId) === "value"
      ? r2
      : undefined;
    if (!entityRole) continue;

    // Never a SECOND preferred constraint on the same entity:
    // `completeness/multiple-preferred-identifiers` calls that
    // contradictory, and a generator producing it would be
    // manufacturing the diagnostic rather than the shape.
    const alreadyPreferred = factTypes.some((other) =>
      other.roles.some((r) => r.playerId === entityRole.playerId)
      && (other.constraints ?? []).some((c) => c.id !== undefined && flagged.has(c.id))
    );
    if (alreadyPreferred) return unchanged;

    // The value's role needs its own uniqueness: without one a value
    // could belong to two entities and identify neither, and
    // `preferredIdentifiers` reads the flag as naming nothing.
    const valueRole = entityRole === r1 ? r2 : r1;
    const onValue = (ft.constraints ?? []).some((c) =>
      c.type === "internal_uniqueness" && c.roleIds.length === 1 && c.roleIds[0] === valueRole.id
    );
    flagged.add(`pref${j}`);
    unchanged[j] = {
      ...ft,
      constraints: [
        ...(ft.constraints ?? []),
        { type: "internal_uniqueness", id: `pref${j}`, roleIds: [entityRole.id!] },
        ...(onValue ? [] : [{ type: "internal_uniqueness" as const, roleIds: [valueRole.id!] }]),
      ],
    };
    return unchanged;
  }
  return unchanged;
}

/** The generation half: raw draws in, element configs out. */
function toPlan(raw: RawModel): ModelPlan {
  const objectTypes = toObjectTypes(raw.objectTypes);
  const skeletons = toFactTypeSkeletons(raw.factTypes, objectTypes);

  const constraintsByOwner = new Map<number, Constraint[]>();
  const flagged = new Set<string>();
  for (const [i, rawConstraint] of raw.constraints.entries()) {
    const materialised = toConstraint(rawConstraint, skeletons, i);
    if (!materialised) continue;
    if (materialised.flagged && materialised.constraint.id !== undefined) {
      flagged.add(materialised.constraint.id);
    }
    const bucket = constraintsByOwner.get(materialised.ownerIndex) ?? [];
    bucket.push(materialised.constraint);
    constraintsByOwner.set(materialised.ownerIndex, bucket);
  }

  const factTypes = withPreferredIdentifier(
    raw,
    skeletons.map((skeleton, j) => ({
      ...skeleton,
      constraints: (constraintsByOwner.get(j) ?? []).filter(isInternalConstraint),
    })),
    objectTypes,
    flagged,
  );
  // Owner by owner, as each fact type once handed its own to the model, so
  // a seed draws the same model it did.
  const constraints = skeletons.flatMap((_, j) =>
    (constraintsByOwner.get(j) ?? []).filter(isExternalConstraint)
  );

  const { configs: subtypeFacts, constraints: overSubtypes } = toSubtypeFacts(
    raw.subtypeFacts,
    objectTypes,
  );

  return {
    model: {
      name: "Generated",
      ...(raw.domainContext !== null ? { domainContext: raw.domainContext } : {}),
      ...(raw.note !== null ? { note: raw.note } : {}),
    },
    objectTypes,
    factTypes,
    preferredFlags: [...flagged],
    // After the constraints across fact types, as a 2.0 load orders them.
    constraints: [...constraints, ...overSubtypes],
    subtypeFacts,
    objectifiedFactTypes: toObjectified(raw.objectified, objectTypes, skeletons, subtypeFacts),
    populations: toPopulations(raw.populations, skeletons),
    // Terms are index-suffixed because the merge keys definitions by
    // term: two definitions sharing one would collapse, and the law
    // would be reporting that rather than what it is about.
    definitions: raw.definitions.map((d, i) => ({
      term: `${d.word}${i}`,
      definition: `${d.word} means something`,
      ...(d.context !== null ? { context: d.context } : {}),
    })),
    diagramLayouts: toDiagramLayouts(raw.diagrams, objectTypes, skeletons),
  };
}

// ---------------------------------------------------------------------------
// The construction half
// ---------------------------------------------------------------------------

/**
 * Build the model from a plan through `OrmModel`'s own `add*` methods.
 *
 * The one place that knows how a model is assembled. When the sealed
 * record builder lands (`core-branching-load.spec.md`), this function is
 * what changes; nothing above it moves.
 */
export function buildModel(plan: ModelPlan): OrmModel {
  const model = new OrmModel(plan.model);
  for (const config of plan.objectTypes) model.addObjectType(config);
  for (const config of plan.factTypes) model.addFactType(config);
  for (const constraint of plan.constraints) model.addConstraint(constraint);
  for (const config of plan.subtypeFacts) model.addSubtypeFact(config);
  for (const config of plan.objectifiedFactTypes) model.addObjectifiedFactType(config);
  for (const config of plan.populations) model.addPopulation(config);
  for (const definition of plan.definitions) model.addDefinition(definition);
  for (const layout of plan.diagramLayouts) model.addDiagramLayout(layout);
  // Last, as the 2.0 loader places them: an objectified fact type's flag
  // names the objectifying type.
  const flagged = new Set(plan.preferredFlags);
  storePreferredFlags(model, (c) => c.id !== undefined && flagged.has(c.id));
  return model;
}

/** Element configs for a structurally valid model, before construction. */
export function arbModelPlan(): fc.Arbitrary<ModelPlan> {
  return arbRawModel.map(toPlan);
}

/** A structurally valid `OrmModel`: the two halves composed. */
export function arbOrmModel(): fc.Arbitrary<OrmModel> {
  return arbModelPlan().map(buildModel);
}

// ---------------------------------------------------------------------------
// The same model under other ids
// ---------------------------------------------------------------------------

/**
 * The prefix `reIdModel` moves ids under. No generated id starts with it
 * (`ot0`, `ft0`, `c0`, `sf0`, `oft0`, `pop.0`, `pref0`), so a re-id'd
 * model shares no id with any drawn one.
 */
export const RE_ID_PREFIX = "x_";

/**
 * The same model with every id it holds replaced, for a law that needs
 * two models whose ids differ.
 *
 * Ids here come from positions, so two drawn models hold the same ones:
 * `ot0` is `T0` in both, every element a diff pairs is paired by id, and
 * a merge of the two translates every id to itself. Six faults planted in
 * the merge's id translation passed every merge law for that reason
 * (docs/specs/model-merge-stages.spec.md, "Can the suite protect a
 * restructure?"). A re-id'd model pairs with its partner by name and
 * content instead, which is the input the translation exists for.
 *
 * Each id keeps the shape a file gives it, so the result reads as a file
 * a person could have written and not as a model no reader produces: a
 * role stays under its fact type's new id (`ft0.r1` to `x_ft0.r1`), a
 * population is named for its fact type (`x_ft0.population`, the second
 * on one fact type `x_ft0.population_2`, as the model's own suffix rule
 * gives), and an instance stays under its population. The merge reads
 * those shapes (`rebaseRoles`, `withPopulationId`), so a flat prefix on
 * every id would leave them unexercised.
 *
 * Through `remapIds`, so every reference follows its id by the one
 * traversal a rename uses; nothing here knows where a model keeps a
 * reference.
 */
export function reIdModel(model: OrmModel): OrmModel {
  const ids = new Map<string, string>();
  const move = (id: string | undefined): void => {
    if (id !== undefined) ids.set(id, `${RE_ID_PREFIX}${id}`);
  };
  /** `id` under its owner's new id where it sits under the old one. */
  const under = (id: string, owner: string, newOwner: string): string =>
    id.startsWith(`${owner}.`)
      ? `${newOwner}${id.slice(owner.length)}`
      : `${RE_ID_PREFIX}${id}`;

  for (const ot of model.objectTypes) move(ot.id);
  for (const ft of model.factTypes) {
    move(ft.id);
    for (const role of ft.roles) ids.set(role.id, under(role.id, ft.id, ids.get(ft.id)!));
  }
  for (const [constraint] of model.everyConstraint()) move(constraint.id);
  for (const sf of model.subtypeFacts) move(sf.id);
  for (const oft of model.objectifiedFactTypes) move(oft.id);

  const taken = new Set<string>();
  for (const population of model.populations) {
    const factTypeId = ids.get(population.factTypeId) ?? population.factTypeId;
    const id = suffixed(populationIdBase(factTypeId), (candidate) => !taken.has(candidate));
    taken.add(id);
    ids.set(population.id, id);
    for (const instance of population.instances) {
      ids.set(instance.id, under(instance.id, population.id, id));
    }
  }
  return remapIds(model, ids);
}

// ---------------------------------------------------------------------------
// Pairs of models, in the forms a law over two draws runs in
// ---------------------------------------------------------------------------

/**
 * The three forms every law over a drawn pair runs in.
 *
 * The arbitrary gives ids by position, so two drawn models hold the same
 * ids: everything the diff pairs, it pairs by id, and the merge translates
 * every incoming id to itself. Run in that form alone, the merge laws passed
 * with any of six faults planted in the merge's id translation
 * (docs/specs/model-merge-stages.spec.md, "Can the suite protect a
 * restructure?"). The other two forms are the two ways a real pair comes
 * to hold different ids for one element:
 *
 * - **Under different ids.** The incoming model is re-id'd, so the pair
 *   shares no id and pairs by name and content: an id a person stated, or
 *   a draft whose ids are its own.
 * - **Through prior ids.** Both models are replayed as a 3.x file is on
 *   load, so each takes format 4.0's name-given ids and keeps the ids it
 *   was drawn with as `priorIds`, and some of the incoming model's names
 *   are changed first. The diff pairs through the prior ids, so a renamed
 *   element is one modification whose two sides hold different ids:
 *   two revisions of one older file, the case most of the merge's
 *   object-type and fact-type translation now exists for.
 *
 * In both, every reference the merge takes from the incoming side has to
 * be translated to arrive. All three run, and none replaces another: only
 * the shared-id form makes two drawn subtype facts and objectifications
 * collide on an id, which is what the determinism law in
 * `tests/laws/merge.law.test.ts` was written for. Populations collide there too, and through prior ids, where a
 * replayed population is named for its fact type and a sample and a
 * significant one on the same fact type are two populations.
 *
 * A form takes plans and not models because a name can only be changed
 * before a model is built. `arbOrmModel` is `arbModelPlan` built, so the
 * laws draw what they drew.
 */
export interface IdForm {
  readonly name: string;
  readonly pairOf: (existing: ModelPlan, incoming: ModelPlan) => readonly [OrmModel, OrmModel];
  /** Whether the pair's ids differ, which is where the diff misreads a join path. */
  readonly idsDiffer: boolean;
}
export const SHARING_IDS: IdForm = {
  name: "sharing ids",
  pairOf: (existing, incoming) => [buildModel(existing), buildModel(incoming)],
  idsDiffer: false,
};
export const UNDER_DIFFERENT_IDS: IdForm = {
  name: "under different ids",
  pairOf: (existing, incoming) => [buildModel(existing), reIdModel(buildModel(incoming))],
  idsDiffer: true,
};
export const THROUGH_PRIOR_IDS: IdForm = {
  name: "through prior ids",
  pairOf: (existing, incoming) => [
    replayInto40(buildModel(existing)),
    replayInto40(buildModel(withSomeRenamed(incoming))),
  ],
  idsDiffer: true,
};
export const ID_FORMS: readonly IdForm[] = [SHARING_IDS, UNDER_DIFFERENT_IDS, THROUGH_PRIOR_IDS];

/** The suffix `withSomeRenamed` gives a name; no generated name carries it. */
export const RENAMED = " renamed";

/**
 * The plan with every second object type and fact type renamed, ids kept.
 *
 * Every second one, from the second: the first of each kind keeps its
 * name, and the merge needs that. Where no element keeps its name under
 * the id two older files share, `refuseCoincidentIds` reads the files as
 * unrelated and refuses every accepted rename, and the laws would be
 * reading a refusal.
 */
function withSomeRenamed(plan: ModelPlan): ModelPlan {
  const renamed = <T extends { readonly name: string; }>(element: T, at: number): T =>
    at % 2 === 1 ? { ...element, name: `${element.name}${RENAMED}` } : element;
  return {
    ...plan,
    objectTypes: plan.objectTypes.map(renamed),
    factTypes: plan.factTypes.map(renamed),
  };
}
