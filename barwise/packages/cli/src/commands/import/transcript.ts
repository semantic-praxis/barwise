import { annotateOrmYaml } from "@barwise/core/annotation";
import {
  buildReasoningTrail,
  createLlmClient,
  MAX_SAMPLES,
  MIN_SAMPLES,
  processTranscript,
  PROVIDER_NAMES,
  sampleTranscript,
  withCallLog,
} from "@barwise/llm";
import type { ProviderName } from "@barwise/llm";
import type { Command } from "commander";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { callLogSink } from "../../workspace/callLogSink.js";
import { mergeImport, openImportTarget } from "../../workspace/importTarget.js";
import { readFile, writeOutput } from "../../workspace/io.js";
import { API_KEY_FLAG, API_KEY_FLAG_DESCRIPTION } from "../apiKeyFlag.js";
import { formatAlternativeFramings, MERGE_YES_HELP, serializer } from "./shared.js";

export function addTranscriptSubcommand(importCmd: Command): void {
  importCmd
    .command("transcript")
    .description("Extract an ORM model from a transcript using an LLM")
    .argument("<file>", "Path to transcript file (.md, .txt)")
    .option("--output <file>", "Write .orm.yaml to file instead of stdout")
    .option(
      "--provider <provider>",
      `LLM provider (${PROVIDER_NAMES.join(", ")}). Auto-detects from env vars if omitted.`,
    )
    .option("--model <model>", "Model override for the LLM provider")
    .option(API_KEY_FLAG, API_KEY_FLAG_DESCRIPTION)
    .option(
      "--base-url <url>",
      "Ollama server URL (only for ollama provider)",
    )
    .option("--name <name>", "Model name (defaults to filename)")
    .option("--no-annotate", "Skip TODO/NOTE annotations in output")
    .option(
      "--alternatives",
      "Also report one alternative framing at the top structural fork",
    )
    .option(
      "--trail",
      "Write a <model>.trail.json reasoning-trail sidecar (requires --output)",
    )
    .option("--yes", MERGE_YES_HELP)
    .option(
      "--samples <n>",
      `Extract n times (${MIN_SAMPLES}-${MAX_SAMPLES}) and report run-to-run disagreement `
        + `as ambiguities; the emitted model is the sample that agrees most with the others. `
        + `Multiplies LLM cost by n.`,
    )
    .action(
      async (
        file: string,
        opts: {
          output?: string;
          provider?: string;
          model?: string;
          baseUrl?: string;
          name?: string;
          annotate: boolean;
          alternatives?: boolean;
          trail?: boolean;
          samples?: string;
          yes?: boolean;
        },
      ) => {
        try {
          const transcript = readFile(file);
          if (!transcript.trim()) {
            process.stderr.write("Error: Transcript file is empty.\n");
            process.exitCode = 1;
            return;
          }

          const samples = opts.samples === undefined ? 1 : Number(opts.samples);
          if (!Number.isInteger(samples) || samples < 1 || samples > MAX_SAMPLES) {
            process.stderr.write(
              `Error: --samples must be an integer between ${MIN_SAMPLES} and ${MAX_SAMPLES}`
                + ` (or 1, the plain single-shot import).\n`,
            );
            process.exitCode = 1;
            return;
          }

          // An existing --output is the user's model, and the extraction will
          // merge into it, asking about each change (import-merge-review.spec.md).
          // Read it before any model call: an unreadable file, or a merge
          // with nobody to ask and no --yes, refuses the import, and finding
          // that out after n paid extractions would throw all of them away.
          const target = openImportTarget(opts.output, opts.yes === true);
          if (target.kind === "refused") {
            process.stderr.write(`${target.message}\n`);
            process.exitCode = target.exitCode;
            return;
          }

          // One sink for both records, correlated by this import, so a
          // call's cost and what the pipeline did with its answer sit
          // together in the log. Undefined unless BARWISE_CALL_LOG is
          // set, in which case nothing is wrapped and nothing computed.
          const sink = callLogSink();
          const correlationId = randomUUID();

          const bare = createLlmClient({
            provider: opts.provider as ProviderName | undefined,
            model: opts.model,
            baseUrl: opts.baseUrl,
          });
          const client = sink === undefined
            ? bare
            : withCallLog(bare, sink, { correlationId });

          const modelName = opts.name ?? basename(file, extname(file));

          process.stderr.write(
            samples > 1
              ? `Extracting ORM model from transcript (${samples} samples)...\n`
              : "Extracting ORM model from transcript...\n",
          );

          const processorOptions = {
            modelName,
            alternatives: opts.alternatives,
            ...(sink !== undefined ? { observer: sink, correlationId } : {}),
          };
          // --samples 1 is the plain import, byte-identical to omitting
          // the flag: one call, no agreement machinery.
          const sampled = samples > 1
            ? await sampleTranscript(transcript, client, { ...processorOptions, samples })
            : undefined;
          const result = sampled
            ?? await processTranscript(transcript, client, processorOptions);

          // Merge into the existing model read above, asking about each
          // change at a terminal and taking each default under --yes. The
          // extraction is a draft, so every path that cannot merge cleanly
          // leaves the file as it is (barwise-v01, barwise-ihc), as
          // `barwise merge` does.
          let finalModel = result.model;
          let unchanged = false;
          if (target.kind === "merge") {
            const merged = await mergeImport(target, result.model);
            if (merged.kind === "stop") {
              if (merged.exitCode !== 0) process.exitCode = merged.exitCode;
              return;
            }
            // Unchanged: nothing to write, but the rest still runs; --trail
            // describes this extraction whether or not it changed the model.
            if (merged.kind === "write") finalModel = merged.model;
            else unchanged = true;
          }

          // Serialize.
          const rawYaml = serializer.serialize(finalModel);
          let output: string;
          if (opts.annotate) {
            const annotated = annotateOrmYaml(rawYaml, result);
            output = annotated.yaml;
          } else {
            output = rawYaml;
          }

          if (!unchanged) {
            writeOutput(output, opts.output);
          }

          if (opts.trail) {
            if (opts.output) {
              const trailPath = opts.output.endsWith(".orm.yaml")
                ? opts.output.replace(/\.orm\.yaml$/, ".trail.json")
                : `${opts.output}.trail.json`;
              writeFileSync(
                trailPath,
                JSON.stringify(buildReasoningTrail(result), null, 2) + "\n",
                "utf-8",
              );
              process.stderr.write(`Reasoning trail written to ${trailPath}.\n`);
            } else {
              process.stderr.write(
                "Note: --trail requires --output; no trail written.\n",
              );
            }
          }

          // Summary to stderr (so stdout stays clean for piping).
          const ots = result.model.objectTypes.length;
          const fts = result.model.factTypes.length;
          const applied = result.constraintProvenance.filter(
            (c) => c.applied,
          ).length;
          const modelNote = result.modelUsed ? ` (model: ${result.modelUsed})` : "";
          process.stderr.write(
            `Extracted ${ots} object types, ${fts} fact types, ${applied} constraints${modelNote}.\n`,
          );

          if (result.warnings.length > 0) {
            process.stderr.write(`${result.warnings.length} warning(s).\n`);
          }
          if (result.ambiguities.length > 0) {
            process.stderr.write(
              `${result.ambiguities.length} ambiguity(ies) detected.\n`,
            );
          }
          if (sampled) {
            const ok = sampled.samples.filter((o) => o.status === "ok").length;
            const n = sampled.agreement.disagreements.length;
            process.stderr.write(
              `Agreement over ${ok} sample(s): ${sampled.agreement.stable} stable element(s), `
                + `${n} disagreement(s)${n > 0 ? " (reported above as ambiguities)" : ""}.\n`,
            );
          }
          const altSection = formatAlternativeFramings(result.alternatives);
          if (altSection) {
            process.stderr.write(altSection + "\n");
          }
        } catch (err) {
          process.stderr.write(`Error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    );
}
