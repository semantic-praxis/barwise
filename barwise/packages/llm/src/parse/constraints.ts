/**
 * Pass 3 of the draft-model parse: apply inferred constraints.
 */

import {
  type Constraint,
  type ExternalConstraint,
  type FactType,
  type InternalConstraint,
  isExternalConstraint,
  type OrmModel,
  type RingType,
} from "@barwise/core";
import { sameConstraint } from "@barwise/core/diff";
import type { ConstraintProvenance, InferredConstraint } from "../ExtractionTypes.js";
import { resolveRolesByPlayerName, VALID_RING_TYPES } from "./helpers.js";

/**
 * Apply inferred constraints to fact types in the model.
 * Mutates `model` and `warnings`; returns the constraint provenance.
 *
 * The extraction keeps 2.0's `is_preferred` flag (orm-format-3, Scope);
 * the id of each uniqueness it flags is added to `preferred`, for the
 * caller to place once objectifications exist (`storePreferredFlags`).
 */
export function parseConstraints(
  section: readonly InferredConstraint[],
  model: OrmModel,
  warnings: string[],
  preferred: Set<string> = new Set(),
): ConstraintProvenance[] {
  const constraintProvenance: ConstraintProvenance[] = [];

  for (const ic of section) {
    const ft = model.getFactTypeByName(ic.fact_type);
    if (!ft) {
      constraintProvenance.push({
        description: ic.description,
        confidence: ic.confidence,
        sourceReferences: ic.source_references ?? [],
        applied: false,
        skipReason: `Fact type "${ic.fact_type}" not found in model.`,
      });
      continue;
    }

    if (ic.type === "internal_uniqueness") {
      // Find the role(s) by player name or role name.
      const roleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      if (roleIds.length > 0) {
        // No id: the model names it from its sentence (iri-identity 6b),
        // and the id it gives is read back from what was stored.
        const constraint: InternalConstraint = { type: "internal_uniqueness", roleIds };

        // Skip duplicate constraints (LLMs often emit the same constraint
        // in multiple phrasings, e.g. "each X has at most one Y" and
        // "each Y identifies at most one X" both targeting the same role).
        // A flagged duplicate flags the uniqueness already present: the
        // identifier it names is that one, and dropping the flag with the
        // duplicate lost it.
        const held = ft.uniquenessOver(roleIds);
        if (held) {
          if (ic.is_preferred && held.id !== undefined) preferred.add(held.id);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: "Duplicate constraint (identical type and roles already present).",
          });
        } else {
          const stored = ft.addConstraint(constraint);
          if (ic.is_preferred && stored.id !== undefined) preferred.add(stored.id);
          else if (ic.is_preferred) {
            // A preferred identifier names a constraint by id, and one the
            // model could not name (decision 19) has none to name it by.
            warnings.push(
              `Uniqueness "${ic.description}" was marked preferred, but the model could not name `
                + `it from its sentence, so it is not set as the preferred identifier.`,
            );
          }
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      } else {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `Could not resolve roles [${
            ic.roles.join(", ")
          }] in fact type "${ic.fact_type}".`,
        });
      }
    } else if (ic.type === "mandatory") {
      const roleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      if (roleIds.length === 1 && roleIds[0]) {
        const mandatoryConstraint: Constraint = {
          type: "mandatory",
          roleId: roleIds[0],
        };
        const skip = skipReasonFor(model, ft, mandatoryConstraint);
        if (skip !== undefined) {
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: skip,
          });
        } else {
          ft.addConstraint(mandatoryConstraint);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      } else {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: roleIds.length === 0
            ? `Could not resolve role [${ic.roles.join(", ")}] in fact type "${ic.fact_type}".`
            : `Mandatory constraint requires exactly one role, got ${roleIds.length}.`,
        });
      }
    } else if (ic.type === "value_constraint") {
      // Role-level value constraint: restrict allowed values for a
      // specific role within a fact type.
      if (!ic.values || ic.values.length === 0) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: "Value constraint has no values specified.",
        });
        continue;
      }

      const roleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      if (roleIds.length !== 1) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: roleIds.length === 0
            ? `Could not resolve role [${ic.roles.join(", ")}] in fact type "${ic.fact_type}".`
            : `Value constraint requires exactly one role, got ${roleIds.length}.`,
        });
      } else {
        const vcConstraint: Constraint = {
          type: "value_constraint",
          roleId: roleIds[0]!,
          values: [...ic.values],
        };
        const skip = skipReasonFor(model, ft, vcConstraint);
        if (skip !== undefined) {
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: skip,
          });
        } else {
          ft.addConstraint(vcConstraint);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      }
    } else if (
      ic.type === "external_uniqueness"
      || ic.type === "disjunctive_mandatory"
      || ic.type === "exclusion"
      || ic.type === "exclusive_or"
    ) {
      // Multi-role constraints, stored on the model as every constraint
      // across fact types is (orm-format-3 WS3c). The roles still resolve
      // within the one fact type the draft names, so one spanning two is
      // not yet reachable from a draft.
      // All four share the same structure: { type, roleIds }.
      const roleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      if (roleIds.length === 0) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `Could not resolve roles [${
            ic.roles.join(", ")
          }] in fact type "${ic.fact_type}".`,
        });
      } else {
        const constraint: ExternalConstraint = {
          type: ic.type,
          roleIds,
        };
        const skip = skipReasonFor(model, ft, constraint);
        if (skip !== undefined) {
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: skip,
          });
        } else {
          model.addConstraint(constraint);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      }
    } else if (ic.type === "frequency") {
      // Frequency constraint: single role with min/max bounds.
      if (ic.min === undefined || ic.min === null) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: "Frequency constraint requires min value.",
        });
        continue;
      }
      if (ic.max === undefined || ic.max === null) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: "Frequency constraint requires max value.",
        });
        continue;
      }

      const roleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      if (roleIds.length !== 1) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: roleIds.length === 0
            ? `Could not resolve role [${ic.roles.join(", ")}] in fact type "${ic.fact_type}".`
            : `Frequency constraint requires exactly one role, got ${roleIds.length}.`,
        });
      } else {
        const freqConstraint: Constraint = {
          type: "frequency",
          roleIds: [roleIds[0]!],
          min: ic.min,
          max: ic.max,
        };
        const skip = skipReasonFor(model, ft, freqConstraint);
        if (skip !== undefined) {
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: skip,
          });
        } else {
          ft.addConstraint(freqConstraint);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      }
    } else if (ic.type === "ring") {
      // Ring constraint: exactly 2 roles, same fact type, with a ring_type.
      if (!ic.ring_type || !VALID_RING_TYPES.has(ic.ring_type)) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: ic.ring_type
            ? `Unrecognized ring_type "${ic.ring_type}".`
            : "Ring constraint requires a ring_type.",
        });
        continue;
      }

      const roleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      if (roleIds.length !== 2) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `Ring constraint requires exactly 2 roles, got ${roleIds.length}.`,
        });
      } else {
        const ringConstraint: Constraint = {
          type: "ring",
          roleId1: roleIds[0]!,
          roleId2: roleIds[1]!,
          ringType: ic.ring_type as RingType,
        };
        const skip = skipReasonFor(model, ft, ringConstraint);
        if (skip !== undefined) {
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: skip,
          });
        } else {
          ft.addConstraint(ringConstraint);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      }
    } else if (ic.type === "subset" || ic.type === "equality") {
      // Subset and equality constraints: two role sequences across two fact types.
      if (!ic.superset_fact_type) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `${ic.type} constraint requires superset_fact_type.`,
        });
        continue;
      }
      if (!ic.superset_roles || ic.superset_roles.length === 0) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `${ic.type} constraint requires superset_roles.`,
        });
        continue;
      }

      const supersetFt = model.getFactTypeByName(ic.superset_fact_type);
      if (!supersetFt) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `Superset fact type "${ic.superset_fact_type}" not found in model.`,
        });
        continue;
      }

      const subsetRoleIds = resolveRolesByPlayerName(ft, ic.roles, model, warnings, ic.description);
      const supersetRoleIds = resolveRolesByPlayerName(
        supersetFt,
        ic.superset_roles,
        model,
        warnings,
        ic.description,
      );

      if (subsetRoleIds.length === 0 || supersetRoleIds.length === 0) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason: `Could not resolve roles for ${ic.type} constraint.`,
        });
      } else if (subsetRoleIds.length !== supersetRoleIds.length) {
        constraintProvenance.push({
          description: ic.description,
          confidence: ic.confidence,
          sourceReferences: ic.source_references ?? [],
          applied: false,
          skipReason:
            `${ic.type} constraint requires matching arity: got ${subsetRoleIds.length} vs ${supersetRoleIds.length}.`,
        });
      } else {
        const constraint: ExternalConstraint = ic.type === "subset"
          ? { type: "subset", subsetRoleIds, supersetRoleIds }
          : { type: "equality", roleIds1: subsetRoleIds, roleIds2: supersetRoleIds };

        const skip = skipReasonFor(model, ft, constraint);
        if (skip !== undefined) {
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: false,
            skipReason: skip,
          });
        } else {
          model.addConstraint(constraint);
          constraintProvenance.push({
            description: ic.description,
            confidence: ic.confidence,
            sourceReferences: ic.source_references ?? [],
            applied: true,
          });
        }
      }
    }
  }

  return constraintProvenance;
}

/**
 * Why a constraint the extraction states is not added, or undefined when it
 * is. One already present is looked for on the fact type for one of its
 * own, and anywhere in the model for one across fact types (orm-format-3,
 * Open decision 9), whichever fact type holds it. A uniqueness is not
 * checked here but by `FactType.uniquenessOver`, so a flagged duplicate can
 * flag the one already present.
 *
 * A duplicate is core's own constraint identity (`sameConstraint`, the
 * diff's key). This kept per-kind rules of its own until barwise-1l2, which
 * had drifted from that key: a second value constraint with other values,
 * or a frequency with other bounds, was dropped as "identical".
 *
 * Those two are still not added, because a role holding both would be
 * narrowed to what both allow, which nothing stated. They are reported as
 * the conflict they are.
 */
function skipReasonFor(
  model: OrmModel,
  ft: FactType,
  candidate: Exclude<Constraint, { type: "internal_uniqueness"; }>,
): string | undefined {
  const held: readonly Constraint[] = isExternalConstraint(candidate)
    ? model.constraints
    : ft.internalConstraints;
  if (held.some((existing) => sameConstraint(existing, candidate))) {
    return `Duplicate constraint (an identical ${candidate.type} is already present).`;
  }
  if (held.some((existing) => sameRoleOtherContent(existing, candidate))) {
    return `Conflicting constraint (a ${candidate.type} on the same role is already present with other content).`;
  }
  return undefined;
}

/** A value constraint or a frequency over the roles another of its kind constrains. */
function sameRoleOtherContent(existing: Constraint, candidate: Constraint): boolean {
  if (existing.type === "value_constraint" && candidate.type === "value_constraint") {
    return existing.roleId === candidate.roleId;
  }
  if (existing.type === "frequency" && candidate.type === "frequency") {
    return arraysEqual([...existing.roleIds].sort(), [...candidate.roleIds].sort());
  }
  return false;
}

/** Compare two readonly string arrays for equality (order-sensitive). */
function arraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}
