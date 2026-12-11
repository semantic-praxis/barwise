/**
 * merge_models tool: merges an incoming model into a base model.
 */

import {
  CURRENT_ORM_VERSION,
  describeMigrationNote,
  type Diagnostic,
  OrmYamlSerializer,
  unmergeableReason,
} from "@barwise/core";
import { diffModels, MERGE_DIFF_OPTIONS, mergeAndValidate } from "@barwise/core/diff";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { writeFileSync } from "node:fs";
import { readSource, type SourceInput, sourcePath } from "../workspace/resolve.js";
import { sourceInputSchema } from "../workspace/sourceSchema.js";

const serializer = new OrmYamlSerializer();

export function registerMergeTool(server: McpServer): void {
  server.registerTool(
    "merge_models",
    {
      title: "Merge ORM Models",
      // The write-back is deliberate (the owner, 2026-10-13: MCP and VS Code
      // are editing tools, so a merge lands in the model being edited), and
      // the CLI's `barwise merge` deliberately does not do it. Say so here:
      // an agent reads this description, not MCP.md (barwise-xjf).
      description: "Merge an incoming ORM model into a base model. Accepts all "
        + "additions and modifications, rejects removals (non-interactive). "
        + "When base is a file path and the merge is valid, the merged model "
        + "is written back to that file (writtenTo in the result); pass base "
        + "as inline YAML to get the result without writing. Returns the "
        + "merged model as inline YAML plus validation results. A base in an "
        + "older format is written in the current one, and migratedFrom and "
        + "migrationNotes say what reading it changed.",
      inputSchema: {
        base: sourceInputSchema("File path or inline YAML for the base model"),
        incoming: sourceInputSchema("File path or inline YAML for the incoming model"),
      },
    },
    async ({ base, incoming }) => {
      return executeMerge(base, incoming);
    },
  );
}

export function executeMerge(
  base: SourceInput,
  incoming: SourceInput,
): { content: Array<{ type: "text"; text: string; }>; } {
  // Read as `barwise migrate` reads: the base is written back in the
  // current format, and reading an older one can change more than its
  // format (an is_preferred flag dropped, one of two kept). Those changes
  // land on disk with the merge, so the result names them (barwise-pwn).
  const read = serializer.migrate(readSource(base));
  const baseModel = read.model;
  // The incoming fragment may reference types from the base without
  // redefining them, so it is read leniently. A 2.0 fragment read that way
  // cannot place its is_preferred flags, and the merge is refused rather
  // than written without them (barwise-n9n.f06).
  const incomingRead = serializer.migrate(readSource(incoming), { lenient: true });
  const refusal = unmergeableReason(incomingRead.notes);
  if (refusal !== undefined) {
    throw new Error(`The incoming model cannot be merged: ${refusal}.`);
  }
  // The incoming side's notes change the merged model as much, so they
  // are named too, apart from the base's.
  const migration = {
    ...(read.from === CURRENT_ORM_VERSION
      ? {}
      : { migratedFrom: read.from, migrationNotes: read.notes.map(describeMigrationNote) }),
    ...(incomingRead.from === CURRENT_ORM_VERSION ? {} : {
      incomingMigratedFrom: incomingRead.from,
      incomingMigrationNotes: incomingRead.notes.map(describeMigrationNote),
    }),
  };
  const incomingModel = incomingRead.model;

  // Compute diff and accept additions/modifications, reject removals.
  const diff = diffModels(baseModel, incomingModel, MERGE_DIFF_OPTIONS);

  if (!diff.hasChanges) {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              yaml: serializer.serialize(baseModel),
              valid: true,
              hasChanges: false,
              ...migration,
              errorCount: 0,
              warningCount: 0,
              diagnostics: [],
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  const accepted = new Set<number>();
  for (let i = 0; i < diff.deltas.length; i++) {
    const d = diff.deltas[i]!;
    if (d.kind === "added" || d.kind === "modified") {
      accepted.add(i);
    }
  }

  const mergeResult = mergeAndValidate(
    baseModel,
    incomingModel,
    diff,
    accepted,
  );

  const yaml = mergeResult.model
    ? serializer.serialize(mergeResult.model)
    : serializer.serialize(baseModel);

  // Write back to the base file when the merge is valid and the base
  // has a file path (a string path or a { path } object).
  let writtenTo: string | undefined;
  const basePath = sourcePath(base);
  if (mergeResult.isValid && basePath) {
    writeFileSync(basePath, yaml, "utf-8");
    writtenTo = basePath;
  }

  // mergeResult.diagnostics contains only structural errors (severity "error").
  // getStructuralErrors filters out warnings intentionally -- a structurally
  // valid merge is safe to write to disk even with completeness warnings.
  const result = {
    yaml,
    valid: mergeResult.isValid,
    hasChanges: true,
    writtenTo,
    ...migration,
    errorCount: mergeResult.diagnostics.length,
    diagnostics: mergeResult.diagnostics.map((d: Diagnostic) => ({
      severity: d.severity,
      ruleId: d.ruleId,
      message: d.message,
    })),
  };

  return {
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
  };
}
