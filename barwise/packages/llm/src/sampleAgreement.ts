/**
 * Agreement over repeated extraction samples
 * (docs/specs/multi-sample-import.spec.md, workstream 1).
 *
 * Pure and deterministic: the same models in the same order produce a
 * byte-identical report. No LLM client, no I/O -- the sampling loop
 * lives in `sampleTranscript`, this file only folds its results.
 *
 * The fold never ranks. N samples cannot say which run is best (that
 * needs a rubric, which production does not have); what they honestly
 * yield is where the transcript underdetermines the model, so
 * disagreement is the deliverable, rendered as the pipeline's own
 * `ambiguities` vocabulary. The one selection made -- which sample to
 * emit as the model -- is the medoid: the sample whose summed
 * disagreement against the others is smallest, ties to the earliest.
 * Provenance stays an observation: the emitted model is always one
 * run's actual output, never a synthesis.
 */
import type { OrmModel } from "@barwise/core";
import { type ConstraintDelta, diffModels, type NamedElementType } from "@barwise/core/diff";
import { UNRELATED_IDS_DIFF } from "./diffOptions.js";
import type { Ambiguity } from "./ExtractionTypes.js";

/**
 * The kinds of element the report covers: the two named ones, and a
 * constraint across fact types, which has no name and is named by its
 * kind and the fact types it spans (barwise-avb).
 */
export type SampledElementType = NamedElementType | ConstraintDelta["elementType"];

/** One element the samples do not agree on. */
export interface SampleDisagreement {
  readonly elementType: SampledElementType;
  /** For a constraint, its kind and span, as "exclusion over A, B". */
  readonly name: string;
  /**
   * "presence": the element is missing from some samples.
   * "shape": present in every sample, but differing from the medoid's
   * form in at least one (constraints, roles, readings...).
   * "naming": a removed+added pair the diff flags as a likely rename.
   */
  readonly kind: "presence" | "shape" | "naming";
  /** Samples agreeing with the majority form (for presence: containing it). */
  readonly agreeing: number;
  readonly total: number;
  /** The rename's other name, for kind "naming". */
  readonly otherName?: string;
}

export interface SampleAgreement {
  /** Index of the sample to emit as the model. */
  readonly medoidIndex: number;
  /** Elements identical across every sample. */
  readonly stable: number;
  readonly disagreements: readonly SampleDisagreement[];
  /** The disagreements, rendered in the pipeline's ambiguity vocabulary. */
  readonly ambiguities: readonly Ambiguity[];
}

/**
 * A constraint name (kind and span): how many samples state one, and how
 * many of those state it in a form the medoid does not.
 */
interface ConstraintTally {
  present: number;
  differing: number;
}

interface ElementTally {
  readonly elementType: NamedElementType;
  readonly name: string;
  count: number;
}

/** The two element namespaces cannot collide: the type prefixes differ. */
function keyOf(elementType: string, name: string): string {
  return `${elementType} ${name}`;
}

/**
 * A constraint across fact types, named as a person reads it: its kind
 * and the fact types it spans, or the subtype relationships it names when
 * it spans none. The diff already names both; this only joins them.
 */
function constraintName(d: ConstraintDelta): string {
  const span = d.factTypes.length > 0 ? d.factTypes : d.roles;
  return `${d.constraintType} over ${span.join(", ")}`;
}

/** Deltas that represent an actual difference between two models. */
function differenceCount(a: OrmModel, b: OrmModel): number {
  return diffModels(a, b, UNRELATED_IDS_DIFF).deltas.filter((d) => d.kind !== "unchanged").length;
}

/**
 * Fold N sampled models into an agreement report. One model is a
 * degenerate but legal input: everything is stable and it is its own
 * medoid. An empty list is a caller error and throws.
 */
export function computeSampleAgreement(models: readonly OrmModel[]): SampleAgreement {
  if (models.length === 0) {
    throw new Error("computeSampleAgreement needs at least one sampled model.");
  }

  // Medoid by summed pairwise disagreement, ties to the earliest
  // sample so the result is deterministic in input order.
  let medoidIndex = 0;
  let best = Infinity;
  for (let i = 0; i < models.length; i++) {
    let sum = 0;
    for (let j = 0; j < models.length; j++) {
      if (j !== i) sum += differenceCount(models[i]!, models[j]!);
    }
    if (sum < best) {
      best = sum;
      medoidIndex = i;
    }
  }
  const medoid = models[medoidIndex]!;
  const total = models.length;

  // Presence: how many samples carry each element, keyed by kind+name
  // (name is the diff's own correspondence key).
  const presence = new Map<string, ElementTally>();
  const tally = (elementType: NamedElementType, name: string): void => {
    const key = keyOf(elementType, name);
    const entry = presence.get(key) ?? { elementType, name, count: 0 };
    entry.count += 1;
    presence.set(key, entry);
  };
  for (const m of models) {
    for (const ot of m.objectTypes) tally("object_type", ot.name);
    for (const ft of m.factTypes) tally("fact_type", ft.name);
  }

  // Shape and naming: each sample against the medoid. A "modified"
  // delta is a shape difference; the diff's synonym candidates are the
  // naming ones.
  const shapeDisagree = new Map<string, ElementTally>();
  const naming = new Map<string, SampleDisagreement>();
  // Constraints across fact types have no name, so the report names one
  // by its kind and span, and that name is its identity here: samples that
  // state an exclusion over the same fact types differently disagree on
  // its shape, not on whether it exists. The diff pairs constraints by
  // content alone under UNRELATED_IDS_DIFF, so it never reports one as
  // modified; a different form reads as one removed and one added, and is
  // folded back into a shape difference by name. Each sample counts once
  // per name, the medoid among them.
  const constraints = new Map<string, ConstraintTally>();
  const constraintTally = (name: string): ConstraintTally => {
    const entry = constraints.get(name) ?? { present: 0, differing: 0 };
    constraints.set(name, entry);
    return entry;
  };
  const inMedoid = new Set<string>();
  for (let i = 0; i < models.length; i++) {
    if (i === medoidIndex) continue;
    const diff = diffModels(medoid, models[i]!, UNRELATED_IDS_DIFF);
    const has = new Set<string>();
    const differs = new Set<string>();
    for (const d of diff.deltas) {
      if (d.elementType === "constraint") {
        const name = constraintName(d);
        if (d.kind !== "added") inMedoid.add(name);
        if (d.kind !== "removed") has.add(name);
        if (d.kind !== "unchanged") differs.add(name);
        continue;
      }
      // Object types and fact types only (constraints are counted
      // above). The exclusion used to name
      // `definition` alone, which silently admitted every kind the diff
      // later learned to emit; naming what this DOES measure is what
      // made the compiler catch the widening when subtype facts and
      // objectifications arrived (WS2 of
      // `docs/specs/typed-diff-all-element-kinds.spec.md`). Extending
      // agreement to the new kinds is a separate question about what a
      // renamed relationship means, and is deliberately not answered
      // here.
      if (d.kind !== "modified") continue;
      if (d.elementType !== "object_type" && d.elementType !== "fact_type") continue;
      const key = keyOf(d.elementType, d.name);
      const entry = shapeDisagree.get(key)
        ?? { elementType: d.elementType, name: d.name, count: 0 };
      entry.count += 1;
      shapeDisagree.set(key, entry);
    }
    for (const name of has) {
      const entry = constraintTally(name);
      entry.present += 1;
      if (differs.has(name)) entry.differing += 1;
    }
    for (const s of diff.synonymCandidates) {
      const key = keyOf(s.elementType, `${s.removedName} ${s.addedName}`);
      if (!naming.has(key)) {
        naming.set(key, {
          elementType: s.elementType,
          name: s.removedName,
          kind: "naming",
          agreeing: 0, // filled below from presence
          total,
          otherName: s.addedName,
        });
      }
    }
  }

  const disagreements: SampleDisagreement[] = [];
  for (const entry of presence.values()) {
    if (entry.count === total) continue;
    disagreements.push({
      elementType: entry.elementType,
      name: entry.name,
      kind: "presence",
      agreeing: entry.count,
      total,
    });
  }
  for (const [key, entry] of shapeDisagree) {
    // Only elements every sample carries: a partially present element
    // is already reported once, as presence.
    const present = presence.get(key);
    if (!present || present.count !== total) continue;
    disagreements.push({
      elementType: entry.elementType,
      name: entry.name,
      kind: "shape",
      agreeing: total - entry.count,
      total,
    });
  }
  for (const d of naming.values()) {
    disagreements.push({
      ...d,
      agreeing: presence.get(keyOf(d.elementType, d.name))?.count ?? 0,
    });
  }
  for (const name of inMedoid) constraintTally(name).present += 1;
  let stableConstraints = 0;
  for (const [name, entry] of constraints) {
    if (entry.present < total) {
      disagreements.push({
        elementType: "constraint",
        name,
        kind: "presence",
        agreeing: entry.present,
        total,
      });
    } else if (entry.differing > 0) {
      disagreements.push({
        elementType: "constraint",
        name,
        kind: "shape",
        agreeing: total - entry.differing,
        total,
      });
    } else {
      stableConstraints += 1;
    }
  }

  const stable = [...presence.values()].filter((e) => e.count === total).length
    - disagreements.filter((d) => d.kind === "shape" && d.elementType !== "constraint").length
    + stableConstraints;

  return {
    medoidIndex,
    stable,
    disagreements,
    ambiguities: disagreements.map(renderAmbiguity),
  };
}

/** How each kind reads in the ambiguity text; a missing kind is a compile error. */
const ELEMENT_LABEL: Record<SampledElementType, string> = {
  object_type: "object type",
  fact_type: "fact type",
  constraint: "constraint",
};

/**
 * A disagreement in the pipeline's own vocabulary: the transcript did
 * not settle this, or the samples would not have split on it. Source
 * references stay empty -- the evidence is the run set, not a line.
 */
function renderAmbiguity(d: SampleDisagreement): Ambiguity {
  const label = ELEMENT_LABEL[d.elementType];
  let description: string;
  switch (d.kind) {
    case "presence":
      description = `Sampled ${d.total} extractions: ${d.agreeing} of ${d.total} `
        + `include the ${label} "${d.name}".`;
      break;
    case "shape":
      description = `Sampled ${d.total} extractions: ${d.total - d.agreeing} of ${d.total} `
        + `model the ${label} "${d.name}" differently${
          d.elementType === "constraint" ? "" : " (constraints, roles, or readings)"
        }.`;
      break;
    case "naming":
      description = `Sampled ${d.total} extractions: the ${label} "${d.name}" `
        + `also appears named "${d.otherName}" -- likely one concept, two names.`;
      break;
  }
  return { description, source_references: [] };
}
