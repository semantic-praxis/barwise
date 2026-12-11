/**
 * export_model tool: exports an ORM model to a specified format.
 */

import {
  type ExportResult,
  getExporter,
  listExporters,
  type OrmModel,
  surrogateKeyFormats,
  surrogateKeysRefusal,
} from "@barwise/core";
import { hashModel, type ManifestExport, recordExport } from "@barwise/core/lineage";
import { registerDbtFormats } from "@barwise/dbt";
import { formatConstraintReport, registerStandardFormats } from "@barwise/formats";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  modelLocation,
  modelsBeside,
  readManifest,
  writeManifest,
} from "../workspace/lineageIo.js";
import {
  isProjectSource,
  readSource,
  resolveModels,
  type SourceInput,
  sourcePath,
} from "../workspace/resolve.js";
import { boundedTextResult, boundText } from "../workspace/response.js";
import { sourceInputSchema } from "../workspace/sourceSchema.js";

// Register the standard formats (DDL, OpenAPI, Avro, SQL, NORMA).
registerStandardFormats();
// Register the dbt connector format.
registerDbtFormats();

export function registerExportModelTool(server: McpServer): void {
  server.registerTool(
    "export_model",
    {
      title: "Export ORM Model",
      description: "Export an ORM 2 model to a specified format (ddl, openapi, etc.). "
        + "Supports validation, annotations, and format-specific options. Pass "
        + "outputPath to write the artifact there and record it in the lineage "
        + "manifest beside the model; a large artifact is always written to a file "
        + "(the cache, without outputPath) and the tool returns its path plus a "
        + "preview. Given a "
        + ".orm-project.yaml manifest, pass `domain` to choose which domain to "
        + "export (a single call produces one artifact).",
      inputSchema: {
        source: sourceInputSchema(
          "File path to .orm.yaml, .orm-project.yaml, or inline YAML content",
        ),
        domain: z
          .string()
          .optional()
          .describe("For a project source, the one domain context to export"),
        format: z
          .string()
          .describe(
            // Derived from the registry (populated above); an earlier
            // version pointed at a list_formats tool that was never
            // registered (barwise-867).
            `Export format name. Available: ${listExporters().map((f) => f.name).join(", ")}`,
          ),
        outputPath: z
          .string()
          .optional()
          .describe(
            "Optional destination file for the exported artifact, written whatever "
              + "its size and recorded in the lineage manifest beside a model file.",
          ),
        options: z
          .object({
            annotate: z
              .boolean()
              .optional()
              .describe(
                "Include TODO/NOTE annotations in output (default: true)",
              ),
            includeExamples: z
              .boolean()
              .optional()
              .describe("Include population examples in output (default: true)"),
            strict: z
              .boolean()
              .optional()
              .describe(
                "Refuse to export if model has validation errors (default: false)",
              ),
            surrogateKeys: z
              .boolean()
              .optional()
              .describe(
                "Give every table keyed on several columns a generated key, the hash of "
                  + "its natural key, and make every reference to one a single column "
                  + `(${surrogateKeyFormats().join(", ")})`,
              ),
          })
          .catchall(z.unknown())
          .optional()
          .describe(
            "Export options. Format-specific options can be included (e.g., title, version for OpenAPI).",
          ),
      },
    },
    async ({ source, domain, format, options, outputPath }) => {
      return executeExportModel(source, format, options, outputPath, domain);
    },
  );
}

/**
 * Spill-file extension for an export format, from the registry's
 * declared extension -- the one answer every surface uses
 * (barwise-867; three surfaces previously answered independently).
 */
function extensionForFormat(format: string): string {
  return listExporters().find((f) => f.name === format)?.extension ?? "txt";
}

export function executeExportModel(
  source: SourceInput,
  format: string,
  options?: Record<string, unknown>,
  outputPath?: string,
  domain?: string,
): { content: Array<{ type: "text"; text: string; }>; } {
  // Get the exporter from the unified registry.
  const exporter = getExporter(format);
  if (!exporter) {
    return jsonError(
      `Unknown export format: "${format}". Available formats: ${
        listExporters().map((f) => f.name).join(", ")
      }`,
    );
  }

  const refusal = options?.["surrogateKeys"] === true ? surrogateKeysRefusal(format) : undefined;
  if (refusal) return jsonError(refusal);

  // Resolve the model to export. A single call yields one artifact, so a
  // multi-domain project must name the `domain` to export.
  let model;
  let projectOptions = {};
  try {
    const { resolved, preferredIdentifierStrategy } = resolveModels(source, domain);
    // A project export types undeclared keys by the project's strategy;
    // an explicit value in the caller's options still wins.
    if (preferredIdentifierStrategy) projectOptions = { preferredIdentifierStrategy };
    if (resolved.length > 1) {
      const available = resolved.map((r) => r.context).join(", ");
      return jsonError(
        `Exporting a project produces one artifact per call. Pass `
          + `"domain" to choose which domain to export. Available: ${available}.`,
      );
    }
    model = resolved[0]!.model;
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : String(error));
  }

  try {
    // Export using the format adapter.
    const result = exporter.export(model, { ...projectOptions, ...options });

    // Return the primary text output, spilling to a file when large.
    // For multi-file formats, the text field contains a combined view.
    const { result: artifact, writtenTo } = boundText(result.text, {
      kind: `export-${format}`,
      source: sourcePath(source),
      outputPath,
      extension: extensionForFormat(format),
    });
    // Only a write to the caller's path is an export; a spill into the
    // cache is how a large answer is returned, and recording it would
    // list cache files as artifacts.
    const lineageNotes = outputPath && writtenTo
      ? recordLineage(source, model, format, result, writtenTo)
      : [];
    // In full: an agent acting on the export needs the predicate and the
    // example, not only the sentence.
    const reportText = formatConstraintReport(result.constraintSpecs, format, {
      detail: true,
      ...(domain ? { domain } : {}),
    });
    // A further block, so `content[0]` stays the artifact.
    const notes = lineageNotes.length > 0
      ? [{ type: "text" as const, text: lineageNotes.join("\n") }]
      : [];
    if (!reportText) return { content: [...artifact.content, ...notes] };
    // Bounded on its own, and never to `outputPath`: that path names the
    // artifact, and a spilled report written there would overwrite it.
    const report = boundedTextResult(reportText, {
      kind: `export-${format}-constraints`,
      source: sourcePath(source),
    });
    return { content: [...artifact.content, ...report.content, ...notes] };
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Record an export written to `artifact` in the lineage manifest beside
 * its model, as `barwise export` does, so the lineage tools on every
 * surface see it (barwise-ace). Returns what the caller should be told:
 * the same things the CLI says on stderr, or why the write was not
 * recorded. A failure here does not undo the write it follows, so it is
 * reported as a note rather than as the call's error.
 */
function recordLineage(
  source: SourceInput,
  model: OrmModel,
  format: string,
  result: ExportResult,
  artifact: string,
): string[] {
  const notRecorded = (why: string) =>
    `${artifact} was written, but not recorded in the lineage manifest: ${why}.`;
  const path = sourcePath(source);
  if (path === undefined) return [notRecorded("inline YAML names no model file to record it for")];
  // Lineage is kept per model file, and the CLI records no project export.
  if (isProjectSource(source)) {
    return [notRecorded("a project's domains are not recorded, as barwise export records none")];
  }
  // The CLI writes and records the files; this writes their combined view,
  // which is not that artifact (surface-mirroring WS2 writes the files).
  if (result.files && result.files.length > 0) {
    return [
      notRecorded(
        `${format} is several files, and this wrote their combined view, not the files `
          + "barwise export writes and records",
      ),
    ];
  }
  const notes: string[] = [];
  // An empty sources list reads as "depends on nothing" (barwise-ofb, R3).
  if (!result.lineage) {
    notes.push(`The ${format} format records no lineage; lineage impact cannot see ${artifact}.`);
  }
  try {
    // An editor passes its buffer with the file's path. Lineage compares an
    // export with the file on disk, so a buffer with unsaved changes would
    // record a model the file does not hold.
    if (readSource(source) !== readFileSync(path, "utf-8")) {
      return [...notes, notRecorded(`${path} has unsaved changes, and lineage reads the file`)];
    }
    const { dir, sourceModel } = modelLocation(path);
    const entry: ManifestExport = {
      artifact,
      format,
      exportedAt: new Date().toISOString(),
      modelHash: hashModel(model),
      sources: result.lineage?.flatMap((l) => l.sources) ?? [],
    };
    const recorded = recordExport(
      readManifest(dir),
      entry,
      { sourceModel, modelsBeside: modelsBeside(dir) },
      model,
    );
    const { claimed, taken } = recorded;
    if (claimed.length > 0) {
      notes.push(
        `Recorded ${claimed.length} older export(s) as ${sourceModel}'s: `
          + claimed.map((e) => e.artifact).join(", "),
      );
    }
    if (taken) {
      notes.push(
        `${artifact} was ${taken.sourceModel}'s export; it is now ${sourceModel}'s, `
          + `and ${taken.sourceModel}'s lineage no longer lists it.`,
      );
    }
    writeManifest(dir, recorded.manifest);
  } catch (error) {
    notes.push(
      `${artifact} was written, but its lineage was not recorded: `
        + (error instanceof Error ? error.message : String(error)),
    );
  }
  return notes;
}

/** A single-field error result, formatted as pretty JSON. */
function jsonError(message: string): { content: Array<{ type: "text"; text: string; }>; } {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }, null, 2) }],
  };
}
