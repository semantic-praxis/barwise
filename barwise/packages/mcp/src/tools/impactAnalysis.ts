/**
 * impact_analysis tool: analyze impact of changing a model element.
 */

import type { OrmModel } from "@barwise/core";
import { analyzeImpact, resolveImpactElement } from "@barwise/core/lineage";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { modelLocation, modelsBeside, readManifest } from "../workspace/lineageIo.js";
import { resolveSource, type SourceInput, sourcePath } from "../workspace/resolve.js";
import { sourceInputSchema } from "../workspace/sourceSchema.js";

export function registerImpactAnalysisTool(server: McpServer): void {
  server.registerTool(
    "impact_analysis",
    {
      title: "Analyze Impact",
      description: "Analyze the impact of changing a model element. "
        + "Given an element ID, or the name of an object type or fact type, returns which "
        + "exported artifacts depend on that element; a reference that names no element is "
        + "refused.",
      inputSchema: {
        source: sourceInputSchema(
          "File path to .orm.yaml (needed to find project directory)",
        ),
        elementId: z
          .string()
          .describe(
            "ID of the model element to analyze (entity, fact type, constraint, etc.), "
              + "or the name of an object type or fact type",
          ),
      },
    },
    async ({ source, elementId }) => {
      return executeImpactAnalysis(source, elementId);
    },
  );
}

export function executeImpactAnalysis(
  source: SourceInput,
  elementId: string,
): { content: Array<{ type: "text"; text: string; }>; } {
  // Locate the manifest next to the model file when the source has a path;
  // otherwise fall back to the current working directory.
  const path = sourcePath(source);
  const location = path ? modelLocation(path) : undefined;
  const dir = location?.dir ?? process.cwd();

  // With a path, only that model's exports are read. Without one there is
  // no model to read for, so every export holding the id is, and the
  // report names each export's model (iri-identity 6a).
  // The model, when it loads, so an id a 3.x file states finds the exports
  // that recorded its 4.0 id (barwise-wcg.v5k). Only with a path: inline,
  // every model's exports are read, and one model's ids say nothing of
  // another's.
  const manifest = readManifest(dir);
  let model: OrmModel | undefined;
  // Set when a path's model did not load: a 3.x id is then not read, which
  // changes the answer, so the caller is told. Inline has no model by design.
  let modelDidNotLoad = false;
  if (location) {
    try {
      model = resolveSource(source);
    } catch {
      modelDidNotLoad = manifest !== undefined;
    }
  }
  // A name is read as its element's id, and a reference naming no element
  // is refused: impact by it would report no artifacts, which reads as
  // "nothing depends on it" (barwise-5m9). Without the model it cannot be
  // checked, and is read as an id.
  const scope = location
    ? { sourceModel: location.sourceModel, modelsBeside: modelsBeside(dir) }
    : undefined;
  const resolved = model === undefined
    ? undefined
    : resolveImpactElement(model, elementId, manifest, scope);
  if (resolved?.found === "nothing") {
    throw new Error(`No element in the model has the id or name "${elementId}".`);
  }
  if (resolved?.found === "names") {
    throw new Error(
      `"${elementId}" names more than one element; pass one of their ids: `
        + `${resolved.ids.join(", ")}.`,
    );
  }
  const report = analyzeImpact(
    manifest,
    resolved?.id ?? elementId,
    scope,
    model,
  );

  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify(
        modelDidNotLoad ? { ...report, modelDidNotLoad: true } : report,
        null,
        2,
      ),
    }],
  };
}
