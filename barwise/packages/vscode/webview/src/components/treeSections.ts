/**
 * The model tree's sections over the serialized model summary, apart from
 * the React component so a unit test can read them (barwise-f2r).
 */
import type { ModelSummary, SummaryUnattachedConstraint } from "@barwise/diagram";

export interface TreeItem {
  readonly id: string;
  readonly label: string;
  readonly badge?: string;
}

export interface SectionDef {
  readonly key: string;
  readonly title: string;
  readonly items: readonly TreeItem[];
}

/**
 * The id the tree selects an unattached constraint by. A 2.0 file usually
 * gives such a constraint no id; position in the summary's list then names
 * it, which is stable for one summary, and the tree and the inspector read
 * the same list.
 */
export function unattachedConstraintKey(c: SummaryUnattachedConstraint, index: number): string {
  return c.id ?? `unattached-constraint-${index}`;
}

/** A constraint type tag as a label: "external_uniqueness" is "External uniqueness". */
export function constraintTypeLabel(type: string): string {
  const words = type.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function treeSections(summary: ModelSummary): SectionDef[] {
  return [
    {
      key: "object-types",
      title: "Object Types",
      items: summary.objectTypes.map((ot) => ({
        id: ot.id,
        label: ot.name,
        badge: ot.kind === "entity" ? "E" : "V",
      })),
    },
    {
      key: "fact-types",
      title: "Fact Types",
      items: summary.factTypes.map((ft) => ({
        id: ft.id,
        label: ft.name,
        ...(ft.constraints.length > 0 && { badge: String(ft.constraints.length) }),
      })),
    },
    {
      key: "subtypes",
      title: "Subtypes",
      items: summary.subtypes.map((sf) => ({
        id: sf.id,
        label: `${sf.subtypeName} is a ${sf.supertypeName}`,
      })),
    },
    // A constraint whose roles resolve to no fact type is in no fact
    // type's list, so without this it would be in neither the tree nor
    // the inspector, just when it needs fixing. Described, as the sidebar
    // describes it, by what it names.
    {
      key: "unattached-constraints",
      title: "Unattached Constraints",
      items: summary.unattachedConstraints.map((c, i) => ({
        id: unattachedConstraintKey(c, i),
        label: c.references.length > 0
          ? `${constraintTypeLabel(c.type)} (${c.references.join(", ")})`
          : constraintTypeLabel(c.type),
      })),
    },
  ];
}
