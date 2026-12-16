/**
 * Registers barwise ORM tools with VS Code's Language Model Tool API
 * (vscode.lm.registerTool). These tools run in the extension host
 * process and have full access to the VS Code API, including Copilot
 * language models -- unlike the MCP stdio server which runs as a
 * separate child process.
 *
 * Each tool wraps the corresponding execute function from @barwise/mcp,
 * except import_transcript and review_model, which call @barwise/llm with
 * the client resolveLlmClient picks. The tools are table-driven: a `register` call per tool pairs
 * its name with a `run` closure and an invocation message, built into a
 * single generic `LanguageModelTool` adapter.
 */

import { OrmYamlSerializer } from "@barwise/core";
import { annotateOrmYaml } from "@barwise/core/annotation";
import type { ElementMatching } from "@barwise/core/diff";
import {
  AnthropicLlmClient,
  buildExistingModelContext,
  processTranscript,
  reviewModel,
} from "@barwise/llm";
import type { LlmClient } from "@barwise/llm";
import {
  type DiffRenameInput,
  executeDescribeDomain,
  executeDiagram,
  executeDiff,
  executeExportModel,
  executeImpactAnalysis,
  executeImportModel,
  executeLineageStatus,
  executeMerge,
  executeQueryModel,
  executeRename,
  executeSchema,
  executeSplit,
  executeValidate,
  executeVerbalize,
  formatReview,
  resolveSource,
  type SourceInput,
  sourcePath,
} from "@barwise/mcp";
import { readFileSync, realpathSync, statSync } from "node:fs";
import * as vscode from "vscode";
import { getAnthropicApiKey } from "../llm/anthropicKey.js";
import { CopilotLlmClient } from "../llm/CopilotLlmClient.js";
import { getOpenModelSource } from "./openModel.js";
import { resolveWriteDir, transcriptText } from "./resolveModelSource.js";

const serializer = new OrmYamlSerializer();

// ---------------------------------------------------------------------------
// Tool input interfaces
// ---------------------------------------------------------------------------

interface ValidateInput {
  source?: string;
  domain?: string;
}

interface VerbalizeInput {
  source?: string;
  factType?: string;
  mode?: "full" | "summary";
  counterexamples?: boolean;
  domain?: string;
  annotate?: boolean;
}

interface SchemaInput {
  source?: string;
  format?: "ddl" | "json";
}

interface DiffInput {
  base?: string;
  incoming: string;
  matching?: ElementMatching;
  renames?: DiffRenameInput[];
}

interface DiagramInput {
  source?: string;
  annotate?: boolean;
}

interface ImportTranscriptInput {
  transcript: string;
  modelName?: string;
}

interface MergeInput {
  base?: string;
  incoming: string;
}

interface RenameInput {
  source?: string;
  domain?: string;
  objectType?: string;
  factType?: string;
  role?: string;
  rolePosition?: number;
  to: string;
  check?: boolean;
}

interface SplitModelInput {
  source?: string;
  projectName: string;
  domains: Record<string, string[]>;
  outDir?: string;
  force?: boolean;
}

interface ExportModelInput {
  source?: string;
  format: string;
  annotate?: boolean;
  includeExamples?: boolean;
  strict?: boolean;
  outputPath?: string;
  domain?: string;
}

interface DescribeDomainInput {
  source?: string;
  focus?: string;
  includePopulations?: boolean;
  filePath?: string;
  domain?: string;
}

interface ImportModelInput {
  source: string;
  // A plain string, validated by the format registry inside
  // executeImportModel -- not a re-listed union (barwise-867). The
  // manifest's languageModelTools enum is the user-facing constraint.
  format: string;
  modelName?: string;
  dialect?: string;
}

interface ReviewModelInput {
  source?: string;
  focus?: string;
}

interface LineageStatusInput {
  source?: string;
}

interface ImpactAnalysisInput {
  source?: string;
  elementId: string;
}

interface QueryModelInput {
  source?: string;
  query: string;
  domain?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extract the text from an MCP-style tool result. */
function toToolResult(
  mcpResult: { content: Array<{ type: "text"; text: string; }>; },
): vscode.LanguageModelToolResult {
  const text = mcpResult.content.map((c) => c.text).join("\n");
  return new vscode.LanguageModelToolResult([
    new vscode.LanguageModelTextPart(text),
  ]);
}

/**
 * Resolve a source parameter: use the model-supplied value if non-empty,
 * otherwise fall back to the open model. The fallback returns
 * `{ path, content }` for an open editor (the live buffer, unsaved edits
 * included) or `{ path }` for a diagram-only model, so a tool acts on what
 * the user sees rather than on whatever the model retyped. Throws if neither
 * is available.
 */
function resolveSourceParam(source: string | undefined): SourceInput {
  if (source && source.trim().length > 0) return source;
  const open = getOpenModelSource();
  if (open) return open;
  throw new Error(
    "No source provided, and no .orm.yaml file is open or shown in a "
      + "diagram. Open or attach an .orm.yaml file, or pass a file path.",
  );
}

/**
 * Resolve the LLM client for the two LLM-backed tools from
 * barwise.llmProvider: Copilot by default (no API key needed), Anthropic
 * when the setting says so.
 *
 * The key comes from `ExtensionContext.secrets`, never from a settings
 * string -- a settings value can be written to `.vscode/settings.json` and
 * committed (docs/specs/keyless-model-access.spec.md). `secrets` is threaded
 * in from the registration below rather than held in a module variable, so
 * there is no initialisation order to get wrong.
 */
async function resolveLlmClient(secrets: vscode.SecretStorage): Promise<LlmClient> {
  const config = vscode.workspace.getConfiguration("barwise");
  const provider = config.get<string>("llmProvider") ?? "copilot";

  if (provider === "anthropic") {
    const apiKey = await getAnthropicApiKey(secrets);
    const model = config.get<string>("anthropicModel") || undefined;
    return new AnthropicLlmClient({ apiKey, model });
  }

  const family = config.get<string>("copilotModelFamily") || undefined;
  return new CopilotLlmClient({ family });
}

// ---------------------------------------------------------------------------
// Bespoke tool bodies (the two LLM-backed tools and export's options)
// ---------------------------------------------------------------------------

/**
 * import_transcript: the LLM client comes from resolveLlmClient, so it
 * follows barwise.llmProvider -- Copilot by default (no API key), or
 * Anthropic with the key from SecretStorage. Provides the open model's
 * types as context when an .orm.yaml file is focused.
 */
async function runImportTranscript(
  input: ImportTranscriptInput,
  secrets: vscode.SecretStorage,
): Promise<vscode.LanguageModelToolResult> {
  const { modelName = "Extracted Model" } = input;
  const transcript = transcriptText(
    input.transcript,
    vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
    readTextFile,
  );
  const client = await resolveLlmClient(secrets);

  let existingModelContext: string | undefined;
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.fileName.endsWith(".orm.yaml")) {
    try {
      const model = serializer.deserialize(editor.document.getText());
      existingModelContext = buildExistingModelContext(model);
    } catch {
      // Non-critical: proceed without context if parsing fails.
    }
  }

  const result = await processTranscript(transcript, client, {
    modelName,
    existingModelContext,
  });

  const yaml = serializer.serialize(result.model);
  const annotated = annotateOrmYaml(yaml, result);

  return new vscode.LanguageModelToolResult([
    new vscode.LanguageModelTextPart(annotated.yaml),
  ]);
}

/** A file's text, or undefined when there is no file at `path`. */
function readTextFile(path: string): string | undefined {
  try {
    return statSync(path).isFile() ? readFileSync(path, "utf-8") : undefined;
  } catch {
    return undefined;
  }
}

/** export_model: forwards only the options the caller actually set. */
function runExportModel(input: ExportModelInput): vscode.LanguageModelToolResult {
  const source = resolveSourceParam(input.source);
  const { format, annotate, includeExamples, strict } = input;
  const opts: Record<string, unknown> = {};
  if (annotate !== undefined) opts.annotate = annotate;
  if (includeExamples !== undefined) opts.includeExamples = includeExamples;
  if (strict !== undefined) opts.strict = strict;
  const result = executeExportModel(
    source,
    format,
    Object.keys(opts).length > 0 ? opts : undefined,
    input.outputPath,
    input.domain,
  );
  return toToolResult(result);
}

/**
 * Rename, refusing when any file it would write has unsaved changes in an
 * editor: the rename is written to disk, and saving the dirty buffer
 * afterwards would undo it in that file alone -- for a project, leaving the
 * other files renamed and this one not. So the files are found by a
 * check-only run first (for a project they are domain and mapping files,
 * never the manifest named as the source), and compared by real path.
 */
function runRename(input: RenameInput): vscode.LanguageModelToolResult {
  const source = resolveSourceParam(input.source);
  if (input.check !== true) {
    const planned = JSON.parse(
      executeRename({ ...input, source, check: true }).content[0]!.text,
    ) as { files?: string[]; };
    const dirty = new Set(
      vscode.workspace.textDocuments.filter((d) => d.isDirty).map((d) => realPath(d.uri.fsPath)),
    );
    const unsaved = (planned.files ?? []).filter((file) => dirty.has(realPath(file)));
    if (unsaved.length > 0) {
      return new vscode.LanguageModelToolResult([
        new vscode.LanguageModelTextPart(JSON.stringify({
          error: `${unsaved.join(", ")} ${unsaved.length === 1 ? "has" : "have"} unsaved changes. `
            + "Save first, then rename: the rename writes these files, and saving the editor's "
            + "version afterwards would undo it there.",
        })),
      ]);
    }
  }
  return toToolResult(executeRename({ ...input, source }));
}

/** A path with symlinks resolved, or as given when it does not exist. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * split_model: a relative outDir is taken against the workspace folder
 * holding the source (else the first folder), never the extension host's
 * working directory -- resolveWriteDir says why.
 */
function runSplitModel(input: SplitModelInput): vscode.LanguageModelToolResult {
  const source = resolveSourceParam(input.source);
  let outDir: string | undefined;
  if (input.outDir !== undefined && input.outDir.trim() !== "") {
    const path = sourcePath(source);
    const folder = (path ? vscode.workspace.getWorkspaceFolder(vscode.Uri.file(path)) : undefined)
      ?? vscode.workspace.workspaceFolders?.[0];
    outDir = resolveWriteDir(input.outDir, folder?.uri.fsPath);
  }
  return toToolResult(
    executeSplit(source, input.projectName, input.domains, outDir, input.force),
  );
}

/** review_model: LLM review via resolveLlmClient, formatted as Markdown. */
async function runReviewModel(
  input: ReviewModelInput,
  secrets: vscode.SecretStorage,
): Promise<vscode.LanguageModelToolResult> {
  const source = resolveSourceParam(input.source);
  const client = await resolveLlmClient(secrets);
  const model = resolveSource(source);
  const result = await reviewModel(model, client, { focus: input.focus });

  return new vscode.LanguageModelToolResult([
    new vscode.LanguageModelTextPart(formatReview(result)),
  ]);
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * A tool's input with each top-level `null` read as absent.
 *
 * The editor hands the model's input over as it came, while the MCP server
 * runs it through zod first. A model that fills an optional field with
 * `null` therefore changed behavior here alone: a parameter default
 * applies only to `undefined`, so verbalize's `annotate: null` turned
 * annotations off and `mode: null` skipped the full mode (barwise-jto).
 * An empty string is left alone: zod's optional strings accept it too, so
 * both surfaces read it the same way.
 */
export function absentForNull<I>(input: I): I {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null)) as I;
}

/**
 * Build a `LanguageModelTool` from a `run` closure and an invocation
 * message (static, or derived from the input), and register it.
 */
function register<I>(
  context: vscode.ExtensionContext,
  name: string,
  run: (input: I) => vscode.LanguageModelToolResult | Promise<vscode.LanguageModelToolResult>,
  message: string | ((input: I) => string),
): void {
  const tool: vscode.LanguageModelTool<I> = {
    async invoke(options, _token) {
      return run(absentForNull(options.input));
    },
    async prepareInvocation(options, _token) {
      return {
        invocationMessage: typeof message === "function"
          ? message(absentForNull(options.input))
          : message,
      };
    },
  };
  context.subscriptions.push(vscode.lm.registerTool(name, tool));
}

/**
 * Register all barwise ORM tools with vscode.lm.registerTool().
 *
 * The tool names must match the `name` field in the
 * `contributes.languageModelTools` declarations in package.json.
 */
export function registerLanguageModelTools(context: vscode.ExtensionContext): void {
  const config = vscode.workspace.getConfiguration("barwise");
  if (!config.get<boolean>("enableMcpServer", true)) return;

  register<ValidateInput>(
    context,
    "barwise_validate_model",
    (i) => toToolResult(executeValidate(resolveSourceParam(i.source), i.domain)),
    "Validating Barwise model...",
  );
  register<VerbalizeInput>(
    context,
    "barwise_verbalize_model",
    (i) =>
      toToolResult(
        executeVerbalize(
          resolveSourceParam(i.source),
          i.factType,
          i.mode,
          i.counterexamples,
          i.domain,
          i.annotate,
        ),
      ),
    "Verbalizing Barwise model...",
  );
  register<SchemaInput>(
    context,
    "barwise_generate_schema",
    (i) => toToolResult(executeSchema(resolveSourceParam(i.source), i.format ?? "ddl")),
    (i) => `Generating ${(i.format ?? "ddl").toUpperCase()} schema...`,
  );
  register<DiffInput>(
    context,
    "barwise_diff_models",
    (i) => toToolResult(executeDiff(resolveSourceParam(i.base), i.incoming, i.matching, i.renames)),
    "Comparing Barwise models...",
  );
  register<DiagramInput>(
    context,
    "barwise_generate_diagram",
    async (i) => toToolResult(await executeDiagram(resolveSourceParam(i.source), i.annotate)),
    "Generating Barwise diagram...",
  );
  register<ImportTranscriptInput>(
    context,
    "barwise_import_transcript",
    (i) => runImportTranscript(i, context.secrets),
    "Extracting Barwise model from transcript...",
  );
  register<MergeInput>(
    context,
    "barwise_merge_models",
    (i) => toToolResult(executeMerge(resolveSourceParam(i.base), i.incoming)),
    "Merging Barwise models...",
  );
  register<RenameInput>(
    context,
    "barwise_rename_element",
    runRename,
    (i) => (i.check ? "Previewing Barwise rename..." : "Renaming in Barwise model..."),
  );
  register<SplitModelInput>(
    context,
    "barwise_split_model",
    runSplitModel,
    (i) =>
      i.outDir ? `Writing Barwise project to ${i.outDir}...` : "Previewing Barwise model split...",
  );
  register<ExportModelInput>(
    context,
    "barwise_export_model",
    runExportModel,
    (i) => `Exporting Barwise model as ${i.format}...`,
  );
  register<DescribeDomainInput>(
    context,
    "barwise_describe_domain",
    (i) =>
      toToolResult(
        executeDescribeDomain(
          resolveSourceParam(i.source),
          i.focus,
          i.includePopulations,
          i.filePath,
          i.domain,
        ),
      ),
    "Describing domain model...",
  );
  register<QueryModelInput>(
    context,
    "barwise_query_model",
    (i) => toToolResult(executeQueryModel(resolveSourceParam(i.source), i.query, i.domain)),
    (i) => `Querying Barwise model: ${i.query}`,
  );
  register<ImportModelInput>(
    context,
    "barwise_import_model",
    async (i) => toToolResult(await executeImportModel(i.source, i.format, i.modelName, i.dialect)),
    (i) => `Importing Barwise model from ${i.format.toUpperCase()}...`,
  );
  register<ReviewModelInput>(
    context,
    "barwise_review_model",
    (i) => runReviewModel(i, context.secrets),
    "Reviewing Barwise model...",
  );
  register<LineageStatusInput>(
    context,
    "barwise_lineage_status",
    (i) => toToolResult(executeLineageStatus(resolveSourceParam(i.source))),
    "Checking lineage status...",
  );
  register<ImpactAnalysisInput>(
    context,
    "barwise_impact_analysis",
    (i) => toToolResult(executeImpactAnalysis(resolveSourceParam(i.source), i.elementId)),
    "Analyzing impact...",
  );
}
