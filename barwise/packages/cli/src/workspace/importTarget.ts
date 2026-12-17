/**
 * Where an import writes when `--output` already holds a model
 * (import-merge-review.spec.md, workstreams 2 and 4).
 *
 * Every import command used to call `writeOutput` over whatever its
 * `--output` named, so a re-import of a changed dbt project or DDL file
 * replaced a hand-edited model without a word. An existing model is now
 * merged into, through the same per-change review as `barwise merge`.
 * The two halves are split by when they run: `openImportTarget` before
 * the import, so a file that cannot be merged into refuses before any
 * work (and, for a transcript, before any paid model call), and
 * `mergeImport` after it.
 */

import { type OrmModel, OrmYamlSerializer } from "@barwise/core";
import { diffModels, MERGE_DIFF_OPTIONS } from "@barwise/core/diff";
import { existsSync } from "node:fs";
import { readFile } from "./io.js";
import { noTerminalReason, reviewMerge, terminalIo } from "./mergeReview.js";

const serializer = new OrmYamlSerializer();

/** What an import's `--output` is, read before the import runs. */
export type ImportTarget =
  /** No `--output`, or no file there yet: write as before. */
  | { readonly kind: "new"; }
  /** A readable model to merge into, and whether to take the defaults. */
  | {
    readonly kind: "merge";
    readonly path: string;
    readonly existing: OrmModel;
    readonly assumeYes: boolean;
  }
  /** Nothing may run: print `message` and exit with `exitCode`. */
  | { readonly kind: "refused"; readonly exitCode: 1 | 2; readonly message: string; };

/**
 * Read `--output` before the import. A file that is not a readable model
 * refuses (exit 1), since merging into it would mean overwriting it; with
 * nobody to ask and no `--yes`, a merge refuses (exit 2), so a script
 * never waits on a prompt.
 */
export function openImportTarget(output: string | undefined, assumeYes: boolean): ImportTarget {
  if (!output || !existsSync(output)) return { kind: "new" };

  let existing: OrmModel;
  try {
    existing = serializer.deserialize(readFile(output));
  } catch (err) {
    return {
      kind: "refused",
      exitCode: 1,
      message: `Error: ${output} exists but is not a readable ORM model `
        + `(${(err as Error).message}). It was left unchanged and nothing was imported; `
        + "choose another --output or move the file aside.",
    };
  }

  // Only the check here: the terminal itself is opened by mergeImport,
  // which closes it, so no path between the two can leave it open.
  if (!assumeYes && !terminalIo(assumeYes).interactive) {
    return { kind: "refused", exitCode: 2, message: `Error: ${noTerminalReason(output)}` };
  }
  return { kind: "merge", path: output, existing, assumeYes };
}

/** What to do with an import once its merge review has run. */
export type MergeImportResult =
  /** Write this model to the target. */
  | { readonly kind: "write"; readonly model: OrmModel; }
  /** Leave the target as it is; the command still succeeds. */
  | { readonly kind: "unchanged"; }
  /** Stop here, with this exit code (0 when the user quit). */
  | { readonly kind: "stop"; readonly exitCode: 0 | 1 | 2; };

/**
 * Review `imported` against the target's model and say what to write.
 * The messages for every outcome but a write go to stderr here, so each
 * command reports them in the same words.
 */
export async function mergeImport(
  target: Extract<ImportTarget, { kind: "merge"; }>,
  imported: OrmModel,
): Promise<MergeImportResult> {
  const diff = diffModels(target.existing, imported, MERGE_DIFF_OPTIONS);
  const io = terminalIo(target.assumeYes);
  let outcome;
  try {
    outcome = await reviewMerge(target.existing, imported, diff, io, target.path);
  } finally {
    io.close();
  }

  switch (outcome.kind) {
    case "merged":
      return { kind: "write", model: outcome.model };
    case "unchanged":
      process.stderr.write(
        outcome.reason === "no-changes"
          ? "No changes detected -- existing model is up to date.\n"
          : `No change applied -- ${target.path} was left unchanged.\n`,
      );
      return { kind: "unchanged" };
    case "quit":
      process.stderr.write("Nothing written.\n");
      return { kind: "stop", exitCode: 0 };
    case "refused":
      process.stderr.write(
        outcome.exitCode === 1
          ? `Error: ${outcome.reason}. The file was left unchanged and nothing was written.\n`
          : `Error: ${outcome.reason}\n`,
      );
      return { kind: "stop", exitCode: outcome.exitCode };
  }
}
