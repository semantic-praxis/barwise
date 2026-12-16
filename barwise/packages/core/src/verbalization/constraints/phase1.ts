/**
 * Phase 1 constraint verbalizations: uniqueness, mandatory, value, and
 * external uniqueness.
 */
import type { ConstraintModel } from "../../model/constraintModel.js";
import type { FactType } from "../../model/FactType.js";
import type { ValueRange } from "../../model/ObjectType.js";
import { splitReading } from "../../model/ReadingOrder.js";
import type { Role } from "../../model/Role.js";
import {
  buildVerbalization,
  kwSeg,
  refSeg,
  textSeg,
  valSeg,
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
  rolePlayer,
} from "./sentence.js";

export function verbalizeInternalUniqueness(
  roleIds: readonly string[],
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  // `factType.hasRole` is not redundant with the arity test. The binary
  // path resolves its role with `findIndex` and then asserts the result
  // is present, so a constraint naming a role of ANOTHER fact type
  // indexes `roles[-1]` and dies on `undefined.playerId`. That is
  // reachable today: `barwise verbalize` crashes on a schema-valid file
  // whose constraint names a real role of a different fact type, and no
  // surface validates before verbalizing (barwise-979). The graph does
  // not close it -- a foreign role resolves -- so the guard is here.
  if (factType.arity === 2 && roleIds.length === 1 && factType.hasRole(roleIds[0]!)) {
    return verbalizeBinaryUniqueness(
      roleIds[0]!,
      factType,
      model,
    );
  }

  if (factType.arity > 2 && roleIds.length < factType.arity) {
    return verbalizeMultiRoleUniqueness(
      roleIds,
      factType,
      model,
    );
  }

  return verbalizeGenericUniqueness(roleIds, factType, model);
}

/**
 * "Each {Subject} <reading, with at most one {Object}>." (binarySentence).
 */
export function verbalizeBinaryUniqueness(
  constrainedRoleId: string,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  return binarySentence(constrainedRoleId, factType, model, "at most one ", "at most one ");
}

/**
 * "Each {Subject} <the rest of the reading, {Object} quantified {forward}>."
 * from a reading that opens with the constrained role, so the words after
 * the object stay ("Each Patient has at most one Doctor as primary
 * doctor", barwise-m1c), else "For each {Subject}, {reverse}
 * {Object} ... that {Subject}." from the reading as given
 * (binary-reverse-reading-verbalization.spec.md, barwise-wsl). The binary
 * uniqueness and mandatory sentences differ only in their quantifiers.
 */
function binarySentence(
  roleId: string,
  factType: FactType,
  model: ConstraintModel,
  forward: string,
  reverse: string,
): Verbalization {
  const own = factType.roles.findIndex((r) => r.id === roleId);

  const each = eachReading(
    model,
    factType,
    own,
    (rest) => quantifiedReading(model, factType, rest, own, forward),
  );
  return buildVerbalization(
    factType.id,
    "constraint",
    each ?? forEachReading(model, factType, own, reverse),
  );
}

/**
 * Multi-role uniqueness on a ternary+ fact type.
 */
export function verbalizeMultiRoleUniqueness(
  roleIds: readonly string[],
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const constrainedIndices = roleIds
    .map((rid) => factType.roles.findIndex((r) => r.id === rid))
    .filter((i) => i >= 0);
  const unconstrainedIndices = factType.roles
    .map((_, i) => i)
    .filter((i) => !constrainedIndices.includes(i));

  const segments: VerbalizationSegment[] = [kwSeg("For each ")];

  for (let i = 0; i < constrainedIndices.length; i++) {
    const role = factType.roles[constrainedIndices[i]!]!;
    const ot = model.getObjectType(role.playerId);
    if (i > 0 && i === constrainedIndices.length - 1) {
      segments.push(textSeg(" and "));
    } else if (i > 0) {
      segments.push(textSeg(", "));
    }
    segments.push(refSeg(ot?.name ?? role.name, role.playerId));
  }

  segments.push(textSeg(" combination, "));
  segments.push(kwSeg("at most one "));

  for (let i = 0; i < unconstrainedIndices.length; i++) {
    const role = factType.roles[unconstrainedIndices[i]!]!;
    const ot = model.getObjectType(role.playerId);
    if (i > 0) {
      segments.push(textSeg(" and "));
    }
    segments.push(refSeg(ot?.name ?? role.name, role.playerId));
  }

  segments.push(textSeg(" applies."));

  return buildVerbalization(factType.id, "constraint", segments);
}

/**
 * Generic fallback for unary or spanning uniqueness.
 */
export function verbalizeGenericUniqueness(
  roleIds: readonly string[],
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const roleNames = roleIds.map((rid) => {
    const role = localRole(factType, rid);
    const ot = model.getObjectType(role.playerId);
    return ot?.name ?? role.name;
  });

  const segments: VerbalizationSegment[] = [
    textSeg("Each combination of "),
  ];

  for (let i = 0; i < roleIds.length; i++) {
    const role = localRole(factType, roleIds[i]!);
    if (i > 0 && i === roleIds.length - 1) {
      segments.push(textSeg(" and "));
    } else if (i > 0) {
      segments.push(textSeg(", "));
    }
    segments.push(refSeg(roleNames[i]!, role.playerId));
  }

  segments.push(textSeg(" is unique in "));
  segments.push(textSeg(factType.name));
  segments.push(textSeg("."));

  return buildVerbalization(factType.id, "constraint", segments);
}

/**
 * "Each {Subject} <reading, with at least one {Object}>." for a binary
 * (binarySentence); the unary and n-ary sentences are verbalizeNaryMandatory's.
 */
export function verbalizeMandatory(
  roleId: string,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  // See `verbalizeInternalUniqueness` for why `hasRole` guards the
  // binary path (barwise-979).
  if (factType.arity === 2 && factType.hasRole(roleId)) {
    return verbalizeBinaryMandatory(roleId, factType, model);
  }

  return verbalizeNaryMandatory(localRole(factType, roleId), factType, model);
}

/**
 * A mandatory role of a unary, ternary or wider fact type
 * (nary-mandatory-verbalization.spec.md): "Each Appointment is for some
 * Patient with some Doctor ..." from a reading that opens with the role,
 * else "For each Agreement, some Party ... signs that Agreement." from the
 * first reading. Every other placeholder names its own player.
 */
function verbalizeNaryMandatory(
  role: Role,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  const own = factType.roles.indexOf(role);
  const subject = rolePlayer(model, factType, own);

  const opening = openingReading(factType, own);
  if (opening) {
    const rest = quantifiedReading(model, factType, opening.rest, own);
    return buildVerbalization(factType.id, "constraint", [
      kwSeg("Each "),
      ...leadSegs(opening.lead),
      subject,
      ...(rest.length > 0 ? [textSeg(" "), ...rest] : []),
      textSeg("."),
    ]);
  }

  return buildVerbalization(
    factType.id,
    "constraint",
    forEachReading(model, factType, own, "some "),
  );
}

export function verbalizeBinaryMandatory(
  roleId: string,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  return binarySentence(roleId, factType, model, "at least one ", "some ");
}

/**
 * "The possible values of {TypeName} are: {'v1', 'v2', ...}."
 */
/**
 * Render a value range as a natural-language phrase, e.g. "between 1 and 10",
 * "at least 18", or "less than 100".
 */
export function describeValueRange(r: ValueRange): string {
  const minIncl = r.minInclusive !== false;
  const maxIncl = r.maxInclusive !== false;
  const lower = minIncl ? `at least ${r.min}` : `greater than ${r.min}`;
  const upper = maxIncl ? `at most ${r.max}` : `less than ${r.max}`;

  if (r.min !== undefined && r.max !== undefined) {
    return minIncl && maxIncl
      ? `between ${r.min} and ${r.max}`
      : `${lower} and ${upper}`;
  }
  if (r.min !== undefined) return lower;
  if (r.max !== undefined) return upper;
  return "any value";
}

export function verbalizeValueConstraint(
  roleId: string | undefined,
  values: readonly string[],
  ranges: readonly ValueRange[] | undefined,
  factType: FactType,
  model: ConstraintModel,
): Verbalization {
  let targetName: string;
  let targetId: string;

  if (roleId) {
    const role = localRole(factType, roleId);
    const ot = model.getObjectType(role.playerId);
    targetName = ot?.name ?? role.name;
    targetId = role.playerId;
  } else {
    targetName = factType.name;
    targetId = factType.id;
  }

  const valueList = [
    ...values.map((v) => `'${v}'`),
    ...(ranges ?? []).map((r) => describeValueRange(r)),
  ].join(", ");

  const segments: VerbalizationSegment[] = [
    textSeg("The possible values of "),
    refSeg(targetName, targetId),
    textSeg(" are: {"),
    valSeg(valueList),
    textSeg("}."),
  ];

  return buildVerbalization(factType.id, "constraint", segments);
}

/**
 * External uniqueness, in the FORML sentence when the constraint has the
 * usual shape: each role in a binary of its own, whose other role is
 * played by one object type (barwise-irx).
 *
 *   For each Building and RoomNumber, at most one Room is in that
 *   Building and has that RoomNumber.
 *
 * Each clause is a reading that opens with the common player's role. When
 * any binary has no such reading, every clause is a whole reading, which
 * the sentence then needs a subject for:
 *
 *   For each Building and RoomNumber, there is at most one Room such
 *   that that Building houses that Room and that RoomNumber numbers that
 *   Room.
 *
 * Any other shape -- a role in a fact type that is not a binary, two roles
 * in one fact type, no common player, a player named twice -- keeps the
 * sentence that names the players only: "The combination of A and B is
 * unique across fact types." Those need a join path to say which instances
 * the combination identifies, and the constraint does not carry one.
 */
export function verbalizeExternalUniqueness(
  roleIds: readonly string[],
  sourceId: string,
  model: ConstraintModel,
): Verbalization {
  const formal = externalUniquenessReading(roleIds, model);
  if (formal) return buildVerbalization(sourceId, "constraint", formal);

  const segments: VerbalizationSegment[] = [
    textSeg("The combination of "),
  ];

  for (let i = 0; i < roleIds.length; i++) {
    // External uniqueness spans fact types, so resolve each role
    // model-wide rather than against the owner fact type alone.
    const role = model.findRole(roleIds[i]!);
    const ot = role ? model.getObjectType(role.playerId) : undefined;
    const name = ot?.name ?? role?.name ?? roleIds[i]!;

    if (i > 0 && i === roleIds.length - 1) {
      segments.push(textSeg(" and "));
    } else if (i > 0) {
      segments.push(textSeg(", "));
    }
    segments.push(refSeg(name, role?.playerId ?? roleIds[i]!));
  }

  segments.push(textSeg(" is unique across fact types."));

  return buildVerbalization(sourceId, "constraint", segments);
}

/** One constrained role: its binary, and the indexes of both its roles there. */
interface ExternalArm {
  readonly factType: FactType;
  readonly own: number;
  readonly common: number;
}

/**
 * The FORML sentence for an external uniqueness, or undefined when the
 * constraint is not one role in each of two or more binaries whose other
 * roles share one player that none of the constrained roles has.
 */
function externalUniquenessReading(
  roleIds: readonly string[],
  model: ConstraintModel,
): VerbalizationSegment[] | undefined {
  if (roleIds.length < 2) return undefined;
  const arms: ExternalArm[] = [];
  for (const roleId of roleIds) {
    const factType = model.factTypes.find((ft) => ft.hasRole(roleId));
    if (!factType || factType.arity !== 2) return undefined;
    if (arms.some((a) => a.factType.id === factType.id)) return undefined;
    const own = factType.roles.findIndex((r) => r.id === roleId);
    arms.push({ factType, own, common: 1 - own });
  }
  const playerOf = (arm: ExternalArm, index: number) => arm.factType.roles[index]!.playerId;
  const commonId = playerOf(arms[0]!, arms[0]!.common);
  if (arms.some((a) => playerOf(a, a.common) !== commonId)) return undefined;
  const named = arms.map((a) => playerOf(a, a.own));
  // "For each Person and Person" names nobody, and a constrained role
  // played by the common player would make "that Room" mean two rooms.
  if (new Set(named).size !== named.length || named.includes(commonId)) return undefined;

  const segments: VerbalizationSegment[] = [kwSeg("For each ")];
  arms.forEach((arm, i) => {
    if (i > 0) segments.push(textSeg(i === arms.length - 1 ? " and " : ", "));
    segments.push(rolePlayer(model, arm.factType, arm.own));
  });
  segments.push(textSeg(", "));

  const first = arms[0]!;
  const common = rolePlayer(model, first.factType, first.common);
  const openings = arms.map((a) => openingReading(a.factType, a.common));
  if (openings.every((o) => o !== undefined)) {
    segments.push(kwSeg("at most one "), common, textSeg(" "));
    arms.forEach((arm, i) => {
      if (i > 0) segments.push(kwSeg(" and "));
      segments.push(...quantifiedReading(model, arm.factType, openings[i]!.rest, arm.own));
    });
  } else {
    segments.push(kwSeg("there is at most one "), common, kwSeg(" such that "));
    arms.forEach((arm, i) => {
      if (i > 0) segments.push(kwSeg(" and "));
      const parts = splitReading(arm.factType.readings[0]!.template).parts;
      segments.push(...quantifiedReading(model, arm.factType, parts, arm.common, "that "));
    });
  }
  segments.push(textSeg("."));
  return segments;
}
