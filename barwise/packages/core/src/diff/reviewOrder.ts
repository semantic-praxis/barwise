/**
 * The order a person reviews a diff's changes in, shared by every surface
 * that asks about them one at a time or in one list
 * (docs/specs/import-merge-review.spec.md, workstream 1).
 *
 * Breaking changes come first, then caution, then safe, because the
 * changes most likely to be rejected should be read while attention is
 * fresh. Within a level the diff's own order holds, so the walk is
 * stable and a re-review shows the changes where they were. Unchanged
 * deltas are left out: there is nothing to decide about them.
 *
 * The result holds indices into `diff.deltas`, not the deltas, because
 * `mergeAndValidate` takes its accepted set as indices.
 */

import type { BreakingLevel, ModelDiffResult } from "./deltas.js";

const LEVEL_RANK: Record<BreakingLevel, number> = {
  breaking: 0,
  caution: 1,
  safe: 2,
};

export function reviewOrder(diff: Pick<ModelDiffResult, "deltas">): number[] {
  return diff.deltas
    .map((delta, index) => ({ delta, index }))
    .filter(({ delta }) => delta.kind !== "unchanged")
    .sort((a, b) =>
      LEVEL_RANK[a.delta.breakingLevel] - LEVEL_RANK[b.delta.breakingLevel]
      || a.index - b.index
    )
    .map(({ index }) => index);
}
