/**
 * validate_model tool: validates an ORM model and returns diagnostics.
 */

import { type Diagnostic, projectRules, ValidationEngine } from "@barwise/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveModels, type SourceInput } from "../workspace/resolve.js";
import { sourceInputSchema } from "../workspace/sourceSchema.js";

export function registerValidateTool(server: McpServer): void {
  server.registerTool(
    "validate_model",
    {
      title: "Validate ORM Model",
      description: "Validate an ORM 2 model from a YAML string or file path. "
        + "Returns structured diagnostics (errors and warnings). Given a "
        + ".orm-project.yaml manifest, validates every domain and the "
        + "project's cross-domain rules (mappings, contexts, products), or one "
        + "domain chosen with `domain`.",
      inputSchema: {
        source: sourceInputSchema(
          "File path to .orm.yaml, .orm-project.yaml, or inline YAML content",
        ),
        domain: z
          .string()
          .optional()
          .describe("For a project source, validate only this one domain context"),
      },
    },
    async ({ source, domain }) => {
      return executeValidate(source, domain);
    },
  );
}

export function executeValidate(
  source: SourceInput,
  domain?: string,
): { content: Array<{ type: "text"; text: string; }>; } {
  // Loaded leniently, because reporting what is wrong with a model is
  // this tool's whole job and a loader throw pre-empts it. The JSON
  // Schema check still runs at parse time; only reference resolution
  // moves to `ValidationEngine`, which reports it (barwise-977).
  const { resolved, problems, project } = resolveModels(source, domain, { lenient: true });

  const blocks = resolved.map(({ context, model }) => {
    const result = summarize(new ValidationEngine().validate(model));
    return context ? { domain: context, ...result } : result;
  });

  // A whole project also gets the cross-domain rules the CLI runs: a
  // mapping to a context that is not a domain, a product over a missing
  // one. They were never run here, so a project the CLI failed passed
  // (barwise-0wa.qh3). Its answer is always the `domains` form, so the
  // project rules have one place whatever the number of domains.
  // Preserve the single-model output byte-for-byte: a plain model, or one
  // chosen domain, resolves to one block with no project rules.
  let payload;
  if (project) {
    const rules = summarize(projectRules(project));
    payload = {
      domains: blocks,
      project: rules,
      valid: rules.valid && blocks.every((b) => b.valid),
    };
  } else {
    payload = blocks.length === 1
      ? blocks[0]
      : { domains: blocks, valid: blocks.every((b) => b.valid) };
  }

  const body = problems.length > 0 ? { ...payload, warnings: problems } : payload;

  return {
    content: [{ type: "text" as const, text: JSON.stringify(body, null, 2) }],
  };
}

function summarize(diagnostics: readonly Diagnostic[]): {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  errors: ReturnType<typeof formatDiagnostic>[];
  warnings: ReturnType<typeof formatDiagnostic>[];
} {
  const errors = diagnostics.filter((d: Diagnostic) => d.severity === "error");
  const warnings = diagnostics.filter((d: Diagnostic) => d.severity === "warning");

  return {
    valid: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors: errors.map(formatDiagnostic),
    warnings: warnings.map(formatDiagnostic),
  };
}

function formatDiagnostic(d: Diagnostic): {
  severity: string;
  ruleId: string;
  message: string;
} {
  return {
    severity: d.severity,
    ruleId: d.ruleId,
    message: d.message,
  };
}
