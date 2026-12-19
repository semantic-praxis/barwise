/**
 * barwise merge <base> <incoming>
 *
 * Merges an incoming model into a base model (docs/specs/cli-surface-parity.spec.md).
 * At a terminal it asks about each change, like `git add -p`; with
 * `--yes` it takes each default, applying additions and modifications
 * and skipping removals (docs/specs/import-merge-review.spec.md).
 *
 * The sibling of `barwise diff`: the same comparison, read in the other
 * direction. Merge reached only the MCP surface until now, the narrowest
 * reach of any shipped capability
 * (docs/unwired-capability-audit-2026-08-20.md).
 *
 * Unlike the MCP tool, this does not write back to the base file. That
 * is defensible for an agent handed both paths and surprising for a
 * command a human typed, so the merged model goes to stdout and
 * `--output` is how you ask for a file.
 */

import {
  CURRENT_ORM_VERSION,
  describeMigrationNote,
  type MigrationResult,
  OrmYamlSerializer,
  unmergeableReason,
} from "@barwise/core";
import { diffModels, MERGE_DIFF_OPTIONS } from "@barwise/core/diff";
import type { Command } from "commander";
import { resolve } from "node:path";
import { readModel, writeOutput } from "../workspace/io.js";
import { reviewMerge, terminalIo } from "../workspace/mergeReview.js";

const serializer = new OrmYamlSerializer();

export function registerMergeCommand(program: Command): void {
  program
    .command("merge")
    .description("Merge an incoming ORM model into a base model")
    .argument("<base>", "Path to base .orm.yaml file")
    .argument("<incoming>", "Path to incoming .orm.yaml file")
    .option("--output <file>", "Write the merged model to a file instead of stdout")
    .option("--format <format>", "Output format (yaml or json)", "yaml")
    .option(
      "--yes",
      "Merge without asking: apply each addition and modification, skip each removal",
    )
    .action(
      async (
        base: string,
        incoming: string,
        opts: { output?: string; format: string; yes?: boolean; },
      ) => {
        try {
          const baseRead = readModel(base);
          // The incoming model may reference base types without
          // redefining them, the same allowance the MCP tool makes.
          const incomingRead = readModel(incoming, { lenient: true });
          // A 2.0 fragment read leniently cannot place its is_preferred
          // flags; merging the rest would drop them with exit 0, so the merge
          // is refused, as `barwise migrate` refuses the file (barwise-n9n.f06).
          const refusal = unmergeableReason(incomingRead.notes);
          if (refusal !== undefined) {
            if (opts.format === "json") {
              process.stdout.write(
                JSON.stringify({ valid: false, refused: refusal }, null, 2) + "\n",
              );
            }
            process.stderr.write(`Error: ${incoming} cannot be merged: ${refusal}.\n`);
            process.exitCode = 1;
            return;
          }
          // What reading either file changed beyond its format goes to
          // stderr, as `merge_models` returns it (barwise-pwn): the merged
          // model is written in the current format, without it.
          reportNotes(base, baseRead);
          reportNotes(incoming, incomingRead);
          const baseModel = baseRead.model;
          const incomingModel = incomingRead.model;
          const diff = diffModels(baseModel, incomingModel, MERGE_DIFF_OPTIONS);

          if (!diff.hasChanges) {
            if (opts.format === "json") {
              process.stdout.write(
                JSON.stringify({ hasChanges: false, valid: true, diagnostics: [] }, null, 2)
                  + "\n",
              );
              return;
            }
            process.stdout.write("No changes to merge.\n");
            return;
          }

          // Ask about each change, breaking first; --yes takes each
          // default, the MCP tool's policy: what was added or changed goes
          // in, and a removal is never acted on unless someone said so.
          // Prompts go to stderr, so stdout can still be piped to a file.
          const io = terminalIo(opts.yes === true);
          let outcome;
          try {
            outcome = await reviewMerge(baseModel, incomingModel, diff, io, base);
          } finally {
            io.close();
          }

          if (outcome.kind === "quit") {
            if (opts.format === "json") {
              process.stdout.write(
                JSON.stringify({ hasChanges: true, quit: true, valid: true }, null, 2) + "\n",
              );
            }
            process.stderr.write("Nothing written.\n");
            return;
          }
          if (outcome.kind === "unchanged") {
            // Every change skipped: the merge is the base as it was. It is
            // still written, as before the review existed, so a caller that
            // sent stdout to a file (which the shell has already emptied)
            // gets a model, not an empty file.
            const yaml = serializer.serialize(baseModel);
            if (opts.format === "json") {
              process.stdout.write(
                JSON.stringify(
                  { hasChanges: true, applied: 0, valid: true, yaml, diagnostics: [] },
                  null,
                  2,
                )
                  + "\n",
              );
              return;
            }
            // An --output that is the base itself already holds it, comments
            // and all; rewriting it would only reformat it.
            if (opts.output && resolve(opts.output) === resolve(base)) {
              process.stderr.write(`No change applied; ${base} was left unchanged.\n`);
              return;
            }
            writeOutput(yaml, opts.output);
            process.stderr.write(
              opts.output
                ? `No change applied; wrote the base model to ${opts.output}.\n`
                : "No change applied; wrote the base model unchanged.\n",
            );
            return;
          }
          if (outcome.kind === "refused" && outcome.exitCode === 2) {
            if (opts.format === "json") {
              process.stdout.write(
                JSON.stringify({ hasChanges: true, valid: false, refused: outcome.reason }, null, 2)
                  + "\n",
              );
            }
            process.stderr.write(`Error: ${outcome.reason}\n`);
            process.exitCode = 2;
            return;
          }
          if (outcome.kind === "refused") {
            // Nothing is written on a structural error, to stdout or to
            // --output. A broken model on disk is worse than no model.
            const diagnostics = outcome.diagnostics ?? [];
            if (opts.format === "json") {
              process.stdout.write(
                JSON.stringify(
                  {
                    hasChanges: true,
                    valid: false,
                    diagnostics: diagnostics.map((d) => ({
                      severity: d.severity,
                      ruleId: d.ruleId,
                      message: d.message,
                    })),
                  },
                  null,
                  2,
                ) + "\n",
              );
            } else {
              process.stderr.write(
                `Merge produced ${diagnostics.length} structural error(s); `
                  + `nothing was written.\n`,
              );
              for (const d of diagnostics) {
                process.stderr.write(`  ${d.ruleId}: ${d.message}\n`);
              }
            }
            process.exitCode = 1;
            return;
          }
          const result = outcome;

          const yaml = serializer.serialize(result.model);

          if (opts.format === "json") {
            process.stdout.write(
              JSON.stringify({ hasChanges: true, valid: true, yaml, diagnostics: [] }, null, 2)
                + "\n",
            );
            return;
          }

          writeOutput(yaml, opts.output);
          if (opts.output) {
            process.stderr.write(`Merged ${result.applied} change(s) into ${opts.output}.\n`);
          }
        } catch (err) {
          process.stderr.write(`Error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    );
}

function reportNotes(file: string, read: MigrationResult): void {
  if (read.from === CURRENT_ORM_VERSION) return;
  for (const n of read.notes) {
    process.stderr.write(`Note: reading ${file} (${read.from}) ${describeMigrationNote(n)}.\n`);
  }
}
