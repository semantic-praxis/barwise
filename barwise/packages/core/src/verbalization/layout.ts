import type { Verbalization } from "./Verbalization.js";

/**
 * Lay a verbalization out as text: one reading per line, with each
 * constraint reading indented two spaces under the fact type (or the
 * section heading) it follows. A constraint with no heading before it,
 * an object type's cardinality, and every other category stay flush left.
 * Cardinality is the one constraint row whose `factTypeIds` is empty: it
 * follows the last fact type's rows but applies to no fact type, and
 * indenting it would read as one of that fact type's constraints.
 *
 * The layout `barwise verbalize` and MCP `verbalize_model` (and through
 * it VS Code's language-model tool) print, so those cannot drift apart
 * again: they did (barwise-j82), when the CLI indented and MCP joined every
 * reading flat, while the capability matrix said verbalize had no
 * divergence. VS Code's palette command still prints its own grouped
 * layout (barwise-iee).
 */
export function layoutVerbalizations(verbalizations: readonly Verbalization[]): string {
  let underHeading = false;
  return verbalizations
    .map((v) => {
      if (v.category === "fact_type" || v.category === "section") {
        underHeading = true;
        return v.text;
      }
      const appliesToNoFactType = v.factTypeIds !== undefined && v.factTypeIds.length === 0;
      return v.category === "constraint" && underHeading && !appliesToNoFactType
        ? `  ${v.text}`
        : v.text;
    })
    .join("\n");
}
