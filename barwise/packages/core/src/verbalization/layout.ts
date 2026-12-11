import type { Verbalization } from "./Verbalization.js";

/**
 * Lay a verbalization out as text: one reading per line, with each
 * constraint reading indented two spaces under the fact type (or the
 * section heading) it follows. A constraint with no heading before it,
 * and every other category, stays flush left.
 *
 * The one text layout every surface prints, so `barwise verbalize` and
 * MCP `verbalize_model` cannot drift apart again: they did (barwise-j82),
 * when the CLI indented and MCP joined every reading flat, while the
 * capability matrix said verbalize had no divergence.
 */
export function layoutVerbalizations(verbalizations: readonly Verbalization[]): string {
  let underHeading = false;
  return verbalizations
    .map((v) => {
      if (v.category === "fact_type" || v.category === "section") {
        underHeading = true;
        return v.text;
      }
      return v.category === "constraint" && underHeading ? `  ${v.text}` : v.text;
    })
    .join("\n");
}
