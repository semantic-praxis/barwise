/**
 * Phase 2 constraint verbalizations: disjunctive mandatory, exclusion,
 * exclusive-or, subset, equality, ring, and frequency.
 */
import type { RingType } from "../../model/Constraint.js";
import type { ConstraintModel } from "../../model/constraintModel.js";
import type { FactType } from "../../model/FactType.js";
import { expandReading, leadOf, splitReading, textOf } from "../../model/ReadingOrder.js";
import type { JoinOperand, RolePath } from "../../model/RolePath.js";
import { subtypeOperands } from "../../model/subtypeOperands.js";
import { assertNever } from "../../util/assertNever.js";
import {
  buildVerbalization,
  kwSeg,
  refSeg,
  textSeg,
  type Verbalization,
  type VerbalizationSegment,
} from "../Verbalization.js";
import {
  eachReading,
  forEachReading,
  leadSegs,
  localRole,
  openingReading,
  quantifiedReading,
  resolveCommonPlayer,
  ringClause,
  ringReading,
  rolePlayer,
} from "./sentence.js";

export function verbalizeDisjunctiveMandatory(
  roleIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const arms = spanningArms(model, roleIds);
  if (!arms) return spanningList("disjunctive_mandatory", roleIds, sourceId, model);
  const segments: VerbalizationSegment[] = [kwSeg("Each ")];
  const commonPlayer = resolveCommonPlayer(roleIds, model);
  segments.push(refSeg(commonPlayer.name, commonPlayer.id));

  for (let i = 0; i < arms.length; i++) {
    if (i > 0 && i === arms.length - 1) {
      segments.push(textSeg(" or "));
    } else if (i > 0) {
      segments.push(textSeg(", "));
    } else {
      segments.push(textSeg(" "));
    }
    segments.push(...arms[i]!);
  }

  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * How many of its subtypes each kind lets an instance of the supertype be,
 * as the verbalization and the ConstraintSpec pseudocode both say it.
 */
export const SUBTYPE_QUANTITY = {
  exclusion: "at most one",
  disjunctive_mandatory: "at least one",
  exclusive_or: "exactly one",
} as const;

/**
 * A constraint over a supertype's subtypes (orm-format-3, Open decision 2):
 * "Each Person is at most one of: Male, Female." for an exclusion, "at
 * least one of" for a disjunctive mandatory (totality) and "exactly one
 * of" for an exclusive-or (a partition). With one subtype, "Each Person
 * is a Male." The supertype is the first subtype fact's; a subtype fact
 * that resolves to nothing is shown by its id.
 */
export function verbalizeSubtypeConstraint(
  kind: "exclusion" | "disjunctive_mandatory" | "exclusive_or",
  subtypeFactIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const { supertypeId, subtypeIds } = subtypeOperands(subtypeFactIds, model);
  const supertype = supertypeId === undefined ? undefined : model.getObjectType(supertypeId);
  const segments: VerbalizationSegment[] = [kwSeg("Each ")];
  segments.push(
    supertype ? refSeg(supertype.name, supertype.id) : textSeg("instance of the supertype"),
  );
  const subtypes = subtypeIds.map((id, i) => {
    const sub = id === undefined ? undefined : model.getObjectType(id);
    return sub ? refSeg(sub.name, sub.id) : textSeg(subtypeFactIds[i]!);
  });
  if (kind === "disjunctive_mandatory" && subtypes.length === 1) {
    segments.push(kwSeg(" is a "), subtypes[0]!, textSeg("."));
    return buildVerbalization(sourceId, "constraint", segments);
  }
  segments.push(kwSeg(` is ${SUBTYPE_QUANTITY[kind]} of: `));
  subtypes.forEach((seg, i) => {
    if (i > 0) segments.push(textSeg(", "));
    segments.push(seg);
  });
  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * "No {Subject} both {pred1} some {Obj1} and {pred2} some {Obj2}."
 */
export function verbalizeExclusion(
  roleIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const arms = spanningArms(model, roleIds);
  if (!arms) return spanningList("exclusion", roleIds, sourceId, model);
  const segments: VerbalizationSegment[] = [kwSeg("No ")];
  const commonPlayer = resolveCommonPlayer(roleIds, model);
  segments.push(refSeg(commonPlayer.name, commonPlayer.id));
  segments.push(textSeg(" both "));

  for (let i = 0; i < arms.length; i++) {
    if (i > 0 && i === arms.length - 1) {
      segments.push(textSeg(" and "));
    } else if (i > 0) {
      segments.push(textSeg(", "));
    }
    segments.push(...arms[i]!);
  }

  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * "Each {Subject} either {pred1} some {Obj1} or {pred2} some {Obj2} but not both."
 */
export function verbalizeExclusiveOr(
  roleIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const arms = spanningArms(model, roleIds);
  if (!arms) return spanningList("exclusive_or", roleIds, sourceId, model);
  const segments: VerbalizationSegment[] = [kwSeg("Each ")];
  const commonPlayer = resolveCommonPlayer(roleIds, model);
  segments.push(refSeg(commonPlayer.name, commonPlayer.id));
  segments.push(textSeg(" either "));

  for (let i = 0; i < arms.length; i++) {
    if (i > 0 && i === arms.length - 1) {
      segments.push(textSeg(" or "));
    } else if (i > 0) {
      segments.push(textSeg(", "));
    }
    segments.push(...arms[i]!);
  }

  segments.push(kwSeg(" but not both"));
  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * "If {roles...} then {roles...}."
 */
export function verbalizeSubset(
  subsetRoleIds: readonly string[],
  supersetRoleIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const owner = soleFactType(model, [...subsetRoleIds, ...supersetRoleIds]);
  const segments: VerbalizationSegment[] = [kwSeg("If ")];

  for (let i = 0; i < subsetRoleIds.length; i++) {
    const label = spanningRoleLabel(model, owner, subsetRoleIds[i]!);
    if (i > 0) segments.push(textSeg(" "));
    segments.push(refSeg(label.text, label.elementId));
  }

  segments.push(kwSeg(" then "));

  for (let i = 0; i < supersetRoleIds.length; i++) {
    const label = spanningRoleLabel(model, owner, supersetRoleIds[i]!);
    if (i > 0) segments.push(textSeg(" "));
    segments.push(refSeg(label.text, label.elementId));
  }

  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * "{roles...} if and only if {roles...}."
 */
export function verbalizeEquality(
  roleIds1: readonly string[],
  roleIds2: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const owner = soleFactType(model, [...roleIds1, ...roleIds2]);
  const segments: VerbalizationSegment[] = [];

  for (let i = 0; i < roleIds1.length; i++) {
    const label = spanningRoleLabel(model, owner, roleIds1[i]!);
    if (i > 0) segments.push(textSeg(" "));
    segments.push(refSeg(label.text, label.elementId));
  }

  segments.push(kwSeg(" if and only if "));

  for (let i = 0; i < roleIds2.length; i++) {
    const label = spanningRoleLabel(model, owner, roleIds2[i]!);
    if (i > 0) segments.push(textSeg(" "));
    segments.push(refSeg(label.text, label.elementId));
  }

  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * Ring constraint verbalization: one FORML sentence shape per ring type
 * (Halpin), exhaustive over `RingType` so a ninth ring type fails to
 * compile here rather than falling to a generic "<Label>: X pred X."
 * rendering (barwise-930). `ring.ts`'s doc comment gives the semantics
 * this wording follows for each type.
 */
export function verbalizeRing(
  roleId1: string,
  roleId2: string,
  ringType: RingType,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const role1 = localRole(factType, roleId1);
  const ot = model.getObjectType(role1.playerId);
  const typeName = ot?.name ?? role1.name;
  const typeId = role1.playerId;
  const name1 = refSeg(typeName + "1", typeId);
  const name2 = refSeg(typeName + "2", typeId);
  const name3 = refSeg(typeName + "3", typeId);
  const same = refSeg(typeName, typeId);

  // The whole reading after the subject, each lead before the name in its
  // own role slot (reading-hyphen-binding.spec.md).
  const reading = ringReading(factType, 0, 1);
  const clause = (
    subject: VerbalizationSegment,
    object: VerbalizationSegment,
    options: { readonly negated?: boolean; readonly determiner?: string; } = {},
  ): VerbalizationSegment[] => ringClause(reading, subject, object, options);

  switch (ringType) {
    case "irreflexive": {
      const segments: VerbalizationSegment[] = [
        kwSeg("No "),
        ...clause(same, same, { determiner: "that same " }),
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "asymmetric": {
      const segments: VerbalizationSegment[] = [
        kwSeg("If "),
        ...clause(name1, name2),
        kwSeg(" then "),
        ...clause(name2, name1, { negated: true }),
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "antisymmetric": {
      const segments: VerbalizationSegment[] = [
        kwSeg("If "),
        ...clause(name1, name2),
        kwSeg(" and "),
        ...clause(name2, name1),
        kwSeg(" then "),
        name1,
        textSeg(" is the same " + typeName + " as "),
        name2,
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "symmetric": {
      const segments: VerbalizationSegment[] = [
        kwSeg("If "),
        ...clause(name1, name2),
        kwSeg(" then "),
        ...clause(name2, name1),
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "transitive": {
      const segments: VerbalizationSegment[] = [
        kwSeg("If "),
        ...clause(name1, name2),
        kwSeg(" and "),
        ...clause(name2, name3),
        kwSeg(" then "),
        ...clause(name1, name3),
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "intransitive": {
      const segments: VerbalizationSegment[] = [
        kwSeg("If "),
        ...clause(name1, name2),
        kwSeg(" and "),
        ...clause(name2, name3),
        kwSeg(" then "),
        ...clause(name1, name3, { negated: true }),
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "acyclic": {
      const segments: VerbalizationSegment[] = [
        kwSeg("No "),
        ...clause(same, same, { determiner: "that same " }),
        textSeg(", directly or through a chain of such relationships."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    case "purely_reflexive": {
      const segments: VerbalizationSegment[] = [
        kwSeg("If "),
        ...clause(name1, name2),
        kwSeg(" then "),
        name1,
        textSeg(" is the same " + typeName + " as "),
        name2,
        textSeg("."),
      ];
      return buildVerbalization(factType.id, "constraint", segments);
    }
    default:
      return assertNever(ringType);
  }
}

/**
 * "Each {Subject} that <reading, with some {Object}> <reading, with
 * <count> instances of {Object}>.", or "For each {Subject}, if <reading>,
 * then that holds for <count> instances of {Object}." when no reading names
 * the subject first: conditional, as a frequency constrains only the
 * instances that play the role (binary-constraint-sentences.spec.md,
 * barwise-zx2).
 */
export function verbalizeFrequency(
  roleIds: readonly string[],
  min: number,
  max: number | "unbounded",
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  if (roleIds.length !== 1) {
    return verbalizeMultiRoleFrequency(roleIds, min, max, factType, model);
  }
  const roleId = roleIds[0]!;
  // See `verbalizeInternalUniqueness` in phase1 for why `hasRole` guards
  // the binary path (barwise-979).
  if (factType.arity !== 2 || !factType.hasRole(roleId)) {
    return verbalizeGenericFrequency(roleId, min, max, factType, model);
  }

  const roleIdx = factType.roles.findIndex((r) => r.id === roleId);
  const otherIdx = roleIdx === 0 ? 1 : 0;

  // "instances of" counts without a plural the model does not hold; the
  // noun agrees with the last number ("at least 1 instance of").
  const bound = max === "unbounded"
    ? `at least ${min}`
    : min === max
    ? `exactly ${min}`
    : `at least ${min} and at most ${max}`;
  const count = `${bound} ${/\b1$/.test(bound) ? "instance" : "instances"} of `;

  // "Each X that <reading> some Y <reading> <count> Y": the frequency
  // restricts only the X that play the role, so it does not say each X does.
  const each = eachReading(model, factType, roleIdx, (rest) => [
    kwSeg("that "),
    ...quantifiedReading(model, factType, rest, roleIdx),
    textSeg(" "),
    ...quantifiedReading(model, factType, rest, roleIdx, count),
  ]);
  return buildVerbalization(
    factType.id,
    "constraint",
    each ?? forEachReading(model, factType, roleIdx, "some ", { other: otherIdx, count }),
  );
}

export function verbalizeGenericFrequency(
  roleId: string,
  min: number,
  max: number | "unbounded",
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const role = localRole(factType, roleId);
  const ot = model.getObjectType(role.playerId);
  const name = ot?.name ?? role.name;

  let quantifier: string;
  if (max === "unbounded") {
    quantifier = `at least ${min} times`;
  } else if (min === max) {
    quantifier = `exactly ${min} times`;
  } else {
    quantifier = `at least ${min} and at most ${max} times`;
  }

  return buildVerbalization(factType.id, "constraint", [
    kwSeg("Each "),
    refSeg(name, role.playerId),
    textSeg(` participates ${quantifier} in `),
    textSeg(factType.name),
    textSeg("."),
  ]);
}

/** "time" or "times" for a count. */
function freqTimes(n: number): string {
  return n === 1 ? "time" : "times";
}

/**
 * "Each combination of {roles} occurs {quantifier}." -- a frequency
 * constraint over a role sequence (a value combination).
 */
function verbalizeMultiRoleFrequency(
  roleIds: readonly string[],
  min: number,
  max: number | "unbounded",
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const names = roleIds.map((rid) => {
    const role = localRole(factType, rid);
    const ot = model.getObjectType(role.playerId);
    return ot?.name ?? role.name;
  });

  let quantifier: string;
  if (max === "unbounded") {
    quantifier = `at least ${min} ${freqTimes(min)}`;
  } else if (min === max) {
    quantifier = `exactly ${min} ${freqTimes(min)}`;
  } else {
    quantifier = `at least ${min} and at most ${max} ${freqTimes(max)}`;
  }

  return buildVerbalization(factType.id, "constraint", [
    kwSeg("Each combination of "),
    textSeg(names.join(", ")),
    kwSeg(` occurs ${quantifier}`),
    textSeg("."),
  ]);
}

const VALUE_COMPARISON_PHRASES: Record<string, string> = {
  "<": "less than",
  "<=": "less than or equal to",
  "=": "equal to",
  "<>": "not equal to",
  ">=": "greater than or equal to",
  ">": "greater than",
};

export function verbalizeValueComparison(
  roleId1: string,
  roleId2: string,
  operator: string,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const role1 = localRole(factType, roleId1);
  const role2 = localRole(factType, roleId2);
  const ot1 = model.getObjectType(role1.playerId);
  const ot2 = model.getObjectType(role2.playerId);
  const name1 = ot1?.name ?? role1.name;
  const name2 = ot2?.name ?? role2.name;
  const phrase = VALUE_COMPARISON_PHRASES[operator] ?? operator;

  return buildVerbalization(factType.id, "constraint", [
    refSeg(name1, role1.playerId),
    textSeg(` must be ${phrase} `),
    refSeg(name2, role2.playerId),
    textSeg("."),
  ]);
}

/**
 * Render a min..max bound as an English quantifier: "at most 5", "at least
 * 2", "exactly 3", or "at least 2 and at most 5". Shared by object-type and
 * unary-role cardinality verbalization.
 */
export function cardinalityQuantifier(min: number, max: number | "unbounded"): string {
  if (max === "unbounded") return `at least ${min}`;
  if (min === max) return `exactly ${min}`;
  if (min === 0) return `at most ${max}`;
  return `at least ${min} and at most ${max}`;
}

/**
 * The predicate text of a unary reading ("{0} is active" -> "is active"),
 * and the words hyphen-bound to its player ("late- {0} arrives" -> lead
 * "late"); the fallback text has neither placeholder nor lead
 * (reading-hyphen-binding.spec.md).
 */
function unaryPredicate(factType: FactType): { readonly text: string; readonly lead: string; } {
  const parts = splitReading(factType.readings[0]?.template ?? "").parts;
  const at = parts.findIndex((p) => p.kind === "role" && p.index === 0);
  const lead = leadOf(parts[at]);
  if (at >= 0) {
    const after = textOf(parts.slice(at + 1)).trim();
    if (after) return { text: after, lead };
  }
  return { text: textOf(parts).trim() || factType.name, lead };
}

/**
 * "The '{predicate}' role is played by {quantifier} {Type} instances." --
 * a unary-role cardinality constraint bounds how many object instances play
 * the unary role.
 */
export function verbalizeCardinality(
  roleId: string,
  min: number,
  max: number | "unbounded",
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const role = localRole(factType, roleId);
  const ot = model.getObjectType(role.playerId);
  const typeName = ot?.name ?? role.name;
  const predicate = unaryPredicate(factType);
  const quantifier = cardinalityQuantifier(min, max);

  return buildVerbalization(factType.id, "constraint", [
    textSeg(`The '${predicate.text}' role is played by `),
    kwSeg(`${quantifier} `),
    ...leadSegs(predicate.lead),
    refSeg(typeName, role.playerId),
    textSeg(" instances."),
  ]);
}

/**
 * "The number of {Type} instances is {quantifier}." -- an object-type
 * cardinality bound on the whole population.
 */
export function verbalizeObjectCardinality(
  objectTypeId: string,
  objectTypeName: string,
  min: number,
  max: number | "unbounded",
): Verbalization {
  const quantifier = cardinalityQuantifier(min, max);
  return buildVerbalization(objectTypeId, "constraint", [
    textSeg("The number of "),
    refSeg(objectTypeName, objectTypeId),
    kwSeg(` instances is ${quantifier}`),
    textSeg("."),
  ]);
}

// ---------------------------------------------------------------------------
// Join constraints (role-path operands)
// ---------------------------------------------------------------------------

const objName = (model: ConstraintModel, otId: string): string =>
  model.getObjectType(otId)?.name ?? otId;

/**
 * How a spanning constraint names one of its roles.
 *
 * Subset and equality read as "If X then Y" and "X if and only if Y",
 * naming the players and nothing else -- which for the spanning case
 * collapses to "If Vendor then Vendor", since such a constraint usually
 * relates the SAME object type playing roles in two different fact
 * types. So a role that is not the owner's is qualified by the fact type
 * it belongs to (barwise-884).
 *
 * The other three spanning verbalizers -- disjunctive mandatory,
 * exclusion, exclusive-or -- do not use this. They name a predicate and
 * its object ("drives some Car"), not a player, and route through
 * `spanningArm` below (barwise-1003).
 */
function spanningRoleLabel(
  model: ConstraintModel,
  owner: FactType | undefined,
  roleId: string,
): { text: string; elementId: string; } {
  const role = model.findRole(roleId);
  // No fact type has it: a dangling reference, and the id is all there
  // is to say.
  if (!role) return { text: roleId, elementId: roleId };

  const name = model.getObjectType(role.playerId)?.name ?? role.name;
  if (owner?.getRoleById(roleId)) return { text: name, elementId: role.playerId };

  const home = factTypeOfRole(model, roleId);
  return {
    text: home ? `${name} in ${home.name}` : name,
    elementId: role.playerId,
  };
}

/**
 * The arms of a one-subject spanning sentence -- disjunctive mandatory,
 * exclusion, exclusive-or -- each saying what the common player does in
 * its role's fact type: "drives some Car", "walks", "works on some Project
 * in some Department". Undefined when an arm can be said neither way
 * below; spanningList says those.
 *
 * The subject is already the common player, so an arm's objects are the
 * players of the OTHER roles. The three callers each used to print the
 * constrained role's own player instead, which gave "Each Person either
 * drives some Car or rides some Person" and was pinned in a golden
 * (barwise-1003).
 *
 * A reading that opens with the role is the modeller's own phrasing, so it
 * wins. Without one, the role's name stands in for the predicate ("owns
 * some Boat"), which is what a role name is for. Except when the name is
 * its player's: that is how the NORMA importer names a role NORMA left
 * unnamed (the NORMA writer reads it the same way), and as a predicate it
 * gave "No Car both Car some Person and Car some Person" (barwise-v70). No
 * reading can supply that arm, so the whole sentence changes form instead.
 *
 * Roles are resolved model-wide because spanning roles are foreign to the
 * owner fact type by design (barwise-884); a role in NO fact type is a
 * dangling reference, and the id is all there is to say.
 */
function spanningArms(
  model: ConstraintModel,
  roleIds: readonly string[],
): VerbalizationSegment[][] | undefined {
  const arms: VerbalizationSegment[][] = [];
  for (const roleId of roleIds) {
    const home = factTypeOfRole(model, roleId);
    const role = home?.getRoleById(roleId);
    if (!home || !role) {
      arms.push([textSeg(roleId + " some "), refSeg(roleId, roleId)]);
      continue;
    }
    // The opening placeholder's lead is omitted because the caller prints
    // the shared subject once (reading-hyphen-binding.spec.md).
    const own = home.roles.indexOf(role);
    const opening = openingReading(home, own);
    if (opening) {
      arms.push(quantifiedReading(model, home, opening.rest, own));
      continue;
    }
    if (role.name === model.getObjectType(role.playerId)?.name) {
      return undefined;
    }
    const arm: VerbalizationSegment[] = [textSeg(role.name)];
    home.roles.forEach((other, index) => {
      if (other !== role) arm.push(textSeg(" some "), rolePlayer(model, home, index));
    });
    arms.push(arm);
  }
  return arms;
}

/**
 * A spanning sentence for roles that spanningArms cannot cut an arm for,
 * written as the readings stand: "For each Car, at most one of the following
 * holds: some Person drives that Car; some Person owns that Car." The same
 * turn a binary constraint takes on such a role ("For each Customer, some
 * Order is placed by that Customer", forEachReading), and the counts the
 * subtype sentence already uses for the three kinds.
 */
function spanningList(
  kind: keyof typeof SUBTYPE_QUANTITY,
  roleIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const commonPlayer = resolveCommonPlayer(roleIds, model);
  const segments: VerbalizationSegment[] = [
    kwSeg("For each "),
    refSeg(commonPlayer.name, commonPlayer.id),
    kwSeg(`, ${SUBTYPE_QUANTITY[kind]} of the following holds: `),
  ];
  roleIds.forEach((roleId, i) => {
    if (i > 0) segments.push(textSeg("; "));
    const home = factTypeOfRole(model, roleId);
    const role = home?.getRoleById(roleId);
    if (!home || !role) {
      segments.push(refSeg(roleId, roleId));
      return;
    }
    // The constructor refuses a fact type with no reading.
    const parts = splitReading(home.readings[0]!.template).parts;
    segments.push(...quantifiedReading(model, home, parts, home.roles.indexOf(role)));
  });
  segments.push(textSeg("."));
  return buildVerbalization(sourceId, "constraint", segments);
}

/**
 * The one fact type holding every role a constraint names, if there is one.
 * A subset or equality whose roles all sit in one fact type labels them by
 * player alone, as it did when that fact type hosted it; one whose roles
 * span fact types names each role's fact type, since no fact type is the
 * constraint's own (orm-format-3, placement by kind).
 */
function soleFactType(model: ConstraintModel, roleIds: readonly string[]): FactType | undefined {
  // A dangling role holds no fact type, and says nothing about whether the
  // others share one.
  const holding = model.factTypesHolding(roleIds);
  return holding.length === 1 ? holding[0] : undefined;
}

/** The fact type owning a role id, scanning the whole model. */
function factTypeOfRole(model: ConstraintModel, roleId: string): FactType | undefined {
  for (const ft of model.factTypes) {
    if (ft.getRoleById(roleId)) return ft;
  }
  return undefined;
}

/** The object type id at path node `index` (0 = root, k = after step k). */
function pathNodeTypeId(path: RolePath, model: ConstraintModel, index: number): string {
  if (index <= 0) return path.root;
  const step = path.steps[index - 1];
  if (!step) return path.root;
  const ft = factTypeOfRole(model, step.exit);
  return ft?.getRoleById(step.exit)?.playerId ?? path.root;
}

/**
 * Each path node's name (0 = root, k = after step k), numbered in path
 * order where two nodes share an object type ("Person1", "Person2"), as
 * `numberedPlayers` numbers a fact type's roles. Without the numbers a
 * hop over a fact type whose roles share a player reads the same in
 * either direction, so a join subset of "Person knows Person" against its
 * converse read as a tautology, though it states symmetry (barwise-yz8).
 *
 * A node whose hop does not resolve takes the root's bare name, as
 * `pathNodeTypeId` falls back to the root, and is not counted: an
 * unresolved node is not known to be a second Person. `numbered: false`
 * gives the bare names, for the join ring sentence, which numbers the
 * relation's two ends itself.
 */
function nodeLabels(path: RolePath, model: ConstraintModel, numbered = true): string[] {
  const rootName = objName(model, path.root);
  const nodes = [
    { name: rootName, resolved: true },
    ...path.steps.map((step) => {
      const playerId = factTypeOfRole(model, step.exit)?.getRoleById(step.exit)?.playerId;
      return playerId === undefined
        ? { name: rootName, resolved: false }
        : { name: objName(model, playerId), resolved: true };
    }),
  ];
  const total = new Map<string, number>();
  for (const n of nodes) if (n.resolved) total.set(n.name, (total.get(n.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return nodes.map((n) => {
    if (!numbered || !n.resolved || total.get(n.name)! < 2) return n.name;
    const ordinal = (seen.get(n.name) ?? 0) + 1;
    seen.set(n.name, ordinal);
    return `${n.name}${ordinal}`;
  });
}

/**
 * A readable chain of each hop's fact-type reading, e.g. "Person was born
 * in Country". Each hop's entry and exit roles take their nodes' names, so
 * "Person1 knows Person2" and "Person2 knows Person1" say which way the
 * hop runs; any other role of the fact type is named by its player.
 */
function pathChain(path: RolePath, model: ConstraintModel, labels: readonly string[]): string {
  if (path.steps.length === 0) return labels[0]!;
  const hops = path.steps.map((step, k) => {
    const ft = factTypeOfRole(model, step.entry);
    if (!ft) return "...";
    const names = ft.roles.map((r) =>
      r.id === step.exit
        ? labels[k + 1]!
        : r.id === step.entry
        ? labels[k]!
        : objName(model, r.playerId)
    );
    return expandReading(ft.readings[0]?.template ?? ft.name, names);
  });
  return hops.join("; then ");
}

/**
 * The projected columns of an operand by the names its chain gives their
 * nodes, e.g. "Person, Country" or "Person1, Person2". An index with no
 * node falls back to the root's bare name, as `pathNodeTypeId` does.
 */
function tupleDesc(
  operand: JoinOperand,
  model: ConstraintModel,
  labels: readonly string[],
): string {
  return operand.projection
    .map((i) => labels[i] ?? objName(model, operand.path.root))
    .join(", ");
}

/** An operand's chain and tuple, named from one set of node labels. */
function describeOperand(
  operand: JoinOperand,
  model: ConstraintModel,
): { chain: string; tuple: string; } {
  const labels = nodeLabels(operand.path, model);
  return {
    chain: pathChain(operand.path, model, labels),
    tuple: tupleDesc(operand, model, labels),
  };
}

/**
 * "For each {Root}, the [{tuple}] from '{subset}' is among those from
 * '{superset}'." -- a join subset constraint over two projected operands.
 */
export function verbalizeJoinSubset(
  subset: JoinOperand,
  superset: JoinOperand,
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const sub = describeOperand(subset, model);
  const sup = describeOperand(superset, model);
  return buildVerbalization(sourceId, "constraint", [
    kwSeg("For each "),
    refSeg(objName(model, subset.path.root), subset.path.root),
    textSeg(`, the [${sub.tuple}] from "${sub.chain}" is among those from "${sup.chain}".`),
  ]);
}

/**
 * "For each {Root}, '{A}' and '{B}' project the same [{tuple}]." -- a join
 * equality constraint over two or more projected operands.
 */
export function verbalizeJoinEquality(
  operands: readonly JoinOperand[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const first = operands[0];
  const described = operands.map((o) => describeOperand(o, model));
  const chains = described.map((d) => `"${d.chain}"`).join(" and ");
  const desc = described[0]?.tuple ?? "tuple";
  return buildVerbalization(sourceId, "constraint", [
    kwSeg("For each "),
    refSeg(first ? objName(model, first.path.root) : "object", first?.path.root ?? ""),
    textSeg(`, ${chains} project the same [${desc}].`),
  ]);
}

/**
 * "For each {Root}, '{A}' and '{B}' share no [{tuple}]." -- a join exclusion
 * constraint over two or more projected operands.
 */
export function verbalizeJoinExclusion(
  operands: readonly JoinOperand[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const first = operands[0];
  const described = operands.map((o) => describeOperand(o, model));
  const chains = described.map((d) => `"${d.chain}"`).join(" and ");
  const desc = described[0]?.tuple ?? "tuple";
  return buildVerbalization(sourceId, "constraint", [
    kwSeg("For each "),
    refSeg(first ? objName(model, first.path.root) : "object", first?.path.root ?? ""),
    textSeg(`, ${chains} share no [${desc}].`),
  ]);
}

/**
 * A ring property of the relation a join path projects
 * (`docs/specs/join-ring-constraint.spec.md`). The relation has no single
 * reading to borrow a predicate from, so the sentence names the path and
 * says it "relates" one end to the other, in the shape `verbalizeRing`
 * gives each ring type.
 */
export function verbalizeJoinRing(
  operand: JoinOperand,
  ringType: RingType,
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const typeId = pathNodeTypeId(operand.path, model, operand.projection[0] ?? 0);
  const typeName = objName(model, typeId);
  const name1 = refSeg(typeName + "1", typeId);
  const name2 = refSeg(typeName + "2", typeId);
  const name3 = refSeg(typeName + "3", typeId);
  const same = refSeg(typeName, typeId);
  const by = `"${pathChain(operand.path, model, nodeLabels(operand.path, model, false))}"`;
  const relates = (a: VerbalizationSegment, b: VerbalizationSegment, verb = "relates") => [
    textSeg(`${verb} `),
    a,
    textSeg(" to "),
    b,
  ];
  const isSame = [name1, textSeg(` is the same ${typeName} as `), name2, textSeg(".")];
  const build = (segments: VerbalizationSegment[]) =>
    buildVerbalization(sourceId, "constraint", segments);

  switch (ringType) {
    case "irreflexive":
      return build([
        kwSeg("No "),
        same,
        textSeg(" is related to that same "),
        same,
        textSeg(` by ${by}.`),
      ]);
    case "acyclic":
      return build([
        kwSeg("No "),
        same,
        textSeg(" is related to that same "),
        same,
        textSeg(` by ${by}, directly or through a chain of such relationships.`),
      ]);
    case "asymmetric":
      return build([
        kwSeg("If "),
        textSeg(`${by} `),
        ...relates(name1, name2),
        kwSeg(" then "),
        textSeg("it "),
        ...relates(name2, name1, "does not relate"),
        textSeg("."),
      ]);
    case "symmetric":
      return build([
        kwSeg("If "),
        textSeg(`${by} `),
        ...relates(name1, name2),
        kwSeg(" then "),
        textSeg("it "),
        ...relates(name2, name1, "relates"),
        textSeg("."),
      ]);
    case "antisymmetric":
      return build([
        kwSeg("If "),
        textSeg(`${by} `),
        ...relates(name1, name2),
        kwSeg(" and "),
        name2,
        textSeg(" to "),
        name1,
        kwSeg(" then "),
        ...isSame,
      ]);
    case "transitive":
      return build([
        kwSeg("If "),
        textSeg(`${by} `),
        ...relates(name1, name2),
        kwSeg(" and "),
        name2,
        textSeg(" to "),
        name3,
        kwSeg(" then "),
        textSeg("it "),
        ...relates(name1, name3),
        textSeg("."),
      ]);
    case "intransitive":
      return build([
        kwSeg("If "),
        textSeg(`${by} `),
        ...relates(name1, name2),
        kwSeg(" and "),
        name2,
        textSeg(" to "),
        name3,
        kwSeg(" then "),
        textSeg("it "),
        ...relates(name1, name3, "does not relate"),
        textSeg("."),
      ]);
    case "purely_reflexive":
      return build([
        kwSeg("If "),
        textSeg(`${by} `),
        ...relates(name1, name2),
        kwSeg(" then "),
        ...isSame,
      ]);
    default:
      return assertNever(ringType);
  }
}
