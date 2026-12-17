import { type ImportResult, OrmYamlSerializer } from "@barwise/core";
import { elementName, type ModelDiffResult } from "@barwise/core/diff";
import type { CandidateFraming } from "@barwise/llm";
import { type ImportTarget, mergeImport } from "../../workspace/importTarget.js";
import { writeOutput } from "../../workspace/io.js";

export const serializer = new OrmYamlSerializer();

/** `--infer-references` on `import model` and `import sql`: one flag, one description. */
/** `--yes` on every import that can write onto an existing model: one flag, one description. */
export const MERGE_YES_HELP = "When --output exists, merge without asking: apply each addition and "
  + "modification, skip each removal";

export const INFER_REFERENCES_HELP =
  "Read a column named after another table's key, with its type, as a reference to it (each one is reported)";
/**
 * Slugify a model name for use in output filenames.
 * Lowercase, remove dots, replace spaces/slashes with hyphens,
 * collapse consecutive hyphens.
 */
export function slugifyModel(model: string): string {
  return model
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[\s/]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Render the alternative framings as a text section, or an empty string
 * when there are none.
 */
export function formatAlternativeFramings(
  alternatives: readonly CandidateFraming[] | undefined,
): string {
  if (!alternatives || alternatives.length === 0) return "";

  const lines = ["Alternative framings:"];
  for (const alt of alternatives) {
    lines.push(`- ${alt.rationale}`);
    lines.push(`  Resolves: ${alt.ambiguityDescription}`);
    lines.push(`  ${summarizeDiff(alt.diff)}`);
  }
  return lines.join("\n");
}

/** A one-line summary of a diff: counts plus the changed element names. */
function summarizeDiff(diff: ModelDiffResult): string {
  let added = 0;
  let removed = 0;
  let modified = 0;
  const changed: string[] = [];
  for (const d of diff.deltas) {
    const label = elementName(d);
    if (d.kind === "added") {
      added += 1;
      changed.push(label);
    } else if (d.kind === "removed") {
      removed += 1;
    } else if (d.kind === "modified") {
      modified += 1;
      changed.push(label);
    }
  }
  let names = "";
  if (changed.length > 0) {
    const shown = changed.slice(0, 6).join(", ");
    names = ` (${shown}${changed.length > 6 ? ", ..." : ""})`;
  }
  return `Diff vs primary: ${added} added, ${modified} modified, ${removed} removed${names}`;
}

/**
 * The end every format and code import shares: report what was imported,
 * then write it, merging into an existing `--output` through the
 * per-change review rather than overwriting it
 * (import-merge-review.spec.md, workstream 4). The summary comes first so
 * the review is read against it.
 */
export async function finishImport(
  result: Pick<ImportResult, "model" | "confidence" | "warnings">,
  target: Exclude<ImportTarget, { kind: "refused"; }>,
  output: string | undefined,
): Promise<void> {
  process.stderr.write(
    `Imported ${result.model.objectTypes.length} object types, `
      + `${result.model.factTypes.length} fact types.\n`,
  );
  process.stderr.write(`Confidence: ${result.confidence}\n`);
  if (result.warnings.length > 0) {
    process.stderr.write(`${result.warnings.length} warning(s):\n`);
    for (const warning of result.warnings) {
      process.stderr.write(`  - ${warning}\n`);
    }
  }

  if (target.kind === "new") {
    writeOutput(serializer.serialize(result.model), output);
    return;
  }
  const merged = await mergeImport(target, result.model);
  if (merged.kind === "write") {
    writeOutput(serializer.serialize(merged.model), target.path);
  } else if (merged.kind === "stop" && merged.exitCode !== 0) {
    process.exitCode = merged.exitCode;
  }
}
