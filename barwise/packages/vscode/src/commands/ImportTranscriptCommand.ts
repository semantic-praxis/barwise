import { OrmYamlSerializer, ProjectSerializer } from "@barwise/core";
import { annotateOrmYaml } from "@barwise/core/annotation";
import { AnthropicLlmClient, processTranscript } from "@barwise/llm";
import type { DraftModelResult, LlmClient } from "@barwise/llm";
import * as path from "node:path";
import * as vscode from "vscode";
import { getAnthropicApiKey } from "../llm/anthropicKey.js";
import { CopilotLlmClient } from "../llm/CopilotLlmClient.js";
import {
  type ImportSource,
  mergeIntoExisting,
  NOTHING_TO_WRITE,
  readExistingTarget,
  sameTarget,
} from "./mergeImport.js";

// Kept for the tests and callers that read the target through this module.
export { readExistingTarget };

const TRANSCRIPT_SOURCE: ImportSource = { name: "the transcript", changes: "extracted changes" };

const serializer = new OrmYamlSerializer();

export class ImportTranscriptCommand {
  /**
   * The secret store, threaded from `activate()`.
   *
   * The Anthropic key used to come from `config.get("anthropicApiKey")`, a
   * settings string that can be committed in `.vscode/settings.json`
   * (docs/specs/keyless-model-access.spec.md). Passed as a constructor
   * argument rather than reached for globally so there is no way to
   * construct this command without deciding where its credential comes
   * from.
   */
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async execute(): Promise<void> {
    // Step 1: Pick the transcript file.
    const files = await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: {
        "Transcripts": ["md", "txt"],
        "All Files": ["*"],
      },
      title: "Select a transcript file",
    });

    if (!files || files.length === 0) return;

    const transcriptUri = files[0]!;
    const transcriptBytes = await vscode.workspace.fs.readFile(transcriptUri);
    const transcript = Buffer.from(transcriptBytes).toString("utf-8");

    if (!transcript.trim()) {
      vscode.window.showWarningMessage("The selected transcript file is empty.");
      return;
    }

    // The draft lands beside the transcript, and merges into a model
    // already there. Read that model before any model call: a file that
    // does not read as a model is the user's, so the import stops and
    // leaves it alone, and finding that out after a paid extraction would
    // throw the extraction away (barwise-akb; the CLI's barwise-v01).
    const baseName = path.basename(
      transcriptUri.fsPath,
      path.extname(transcriptUri.fsPath),
    );
    const outputUri = vscode.Uri.file(
      path.join(path.dirname(transcriptUri.fsPath), `${baseName}.orm.yaml`),
    );
    const existing = await readExistingTarget(outputUri);
    if (existing.kind === "unreadable") {
      vscode.window.showErrorMessage(
        `${path.basename(outputUri.fsPath)} ${existing.reason}, so it was left unchanged `
          + "and nothing was extracted. Save, fix or move the file, then import again.",
      );
      return;
    }

    // Step 2: Pick the LLM model.
    const config = vscode.workspace.getConfiguration("barwise");
    const provider = config.get<string>("llmProvider") ?? "copilot";
    const defaultLlmModel = await getDefaultLlmModel();
    const selection = await buildLlmClientWithPicker(
      provider,
      config,
      defaultLlmModel,
      this.secrets,
    );
    if (!selection) return; // User cancelled model selection.
    const { client, modelLabel } = selection;

    // Step 3: Ask for a model name.
    const modelName = await vscode.window.showInputBox({
      prompt: "Name for the extracted model",
      value: baseName,
      validateInput: (v) => v.trim().length === 0 ? "Model name is required" : null,
    });

    if (!modelName) return;

    // Step 4: Run the extraction with progress.
    const transcriptFileName = path.basename(transcriptUri.fsPath);
    let result: DraftModelResult;
    try {
      result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Extracting Barwise model from ${transcriptFileName} [${modelLabel}]...`,
          cancellable: false,
        },
        async () => {
          return processTranscript(transcript, client, { modelName });
        },
      );
    } catch (err) {
      vscode.window.showErrorMessage(
        `Transcript extraction failed: ${(err as Error).message}`,
      );
      return;
    }

    // Step 5: Merge into the existing model, if there is one.
    const finalModel = existing.kind === "model"
      ? await mergeIntoExisting(existing, result.model, TRANSCRIPT_SOURCE)
      : result.model;
    if (finalModel === undefined) return; // Cancelled, or the merge failed.

    // Step 6 runs only when there is something to write. When the merge
    // left the model as it was, the summary and the log still report what
    // the extraction found, as the CLI does.
    let todoCount = 0;
    let noteCount = 0;
    if (finalModel !== NOTHING_TO_WRITE) {
      // Step 6: Serialize and annotate, then write over the file the merge
      // was computed from and no other. The extraction and the review can
      // take minutes, and a target created or edited meanwhile would be
      // replaced by a draft or a merge that never saw it. The re-read
      // narrows that window to the one await before the write; it does
      // not close it.
      const rawYaml = serializer.serialize(finalModel);
      const annotated = annotateOrmYaml(rawYaml, result);
      const current = await readExistingTarget(outputUri);
      if (!sameTarget(existing, current)) {
        const name = path.basename(outputUri.fsPath);
        vscode.window.showErrorMessage(
          current.kind === "unreadable"
            ? `${name} ${current.reason}, so it was left unchanged and the draft was not written; import again.`
            : current.kind === "absent"
            ? `${name} was removed while the transcript was being imported, so the merge was not written; import again.`
            : `${name} changed while the transcript was being imported. `
              + "It was left unchanged and the draft was not written; import again.",
        );
        return;
      }
      await vscode.workspace.fs.writeFile(
        outputUri,
        Buffer.from(annotated.yaml, "utf-8"),
      );
      todoCount = annotated.todoCount;
      noteCount = annotated.noteCount;
    }

    // Step 7: Open the model, written or left as it was.
    if (finalModel !== NOTHING_TO_WRITE || existing.kind === "model") {
      const doc = await vscode.workspace.openTextDocument(outputUri);
      await vscode.window.showTextDocument(doc);
    }

    // Step 8: Report results.
    const summary = buildSummary(result, todoCount, noteCount);
    vscode.window.showInformationMessage(summary);

    // Step 9: Log to output channel.
    const verbose = config.get<boolean>("verboseLogging") ?? false;
    const hasWarnings = result.warnings.length > 0 || result.ambiguities.length > 0;
    const shouldLog = verbose || hasWarnings || result.modelUsed;

    if (shouldLog) {
      const channel = vscode.window.createOutputChannel("Barwise Transcript Import");
      channel.appendLine(`=== Import: ${modelName} ===`);
      channel.appendLine(`Transcript: ${transcriptFileName}`);
      if (result.modelUsed) {
        channel.appendLine(`Model used: ${result.modelUsed}`);
      }
      if (result.latencyMs !== undefined) {
        channel.appendLine(`Latency: ${result.latencyMs}ms`);
      }
      if (result.usage) {
        const parts: string[] = [];
        if (result.usage.promptTokens !== undefined) {
          parts.push(`prompt=${result.usage.promptTokens}`);
        }
        if (result.usage.completionTokens !== undefined) {
          parts.push(`completion=${result.usage.completionTokens}`);
        }
        if (parts.length > 0) {
          channel.appendLine(`Token usage: ${parts.join(", ")}`);
        }
      }
      channel.appendLine(`Prompt length: ${transcript.length} chars`);
      channel.appendLine("");

      if (verbose && result.rawResponse) {
        channel.appendLine("RAW LLM RESPONSE:");
        channel.appendLine(result.rawResponse);
        channel.appendLine("");
      }

      if (result.ambiguities.length > 0) {
        channel.appendLine("AMBIGUITIES:");
        for (const a of result.ambiguities) {
          channel.appendLine(`  - ${a.description}`);
          for (const ref of a.source_references) {
            channel.appendLine(`    [lines ${ref.lines[0]}-${ref.lines[1]}] "${ref.excerpt}"`);
          }
        }
        channel.appendLine("");
      }

      if (result.warnings.length > 0) {
        channel.appendLine("WARNINGS:");
        for (const w of result.warnings) {
          channel.appendLine(`  - ${w}`);
        }
        channel.appendLine("");
      }

      const skipped = result.constraintProvenance.filter((c) => !c.applied);
      if (skipped.length > 0) {
        channel.appendLine("SKIPPED CONSTRAINTS:");
        for (const c of skipped) {
          channel.appendLine(`  - ${c.description}`);
          channel.appendLine(`    Reason: ${c.skipReason}`);
        }
      }

      channel.show(true);
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface LlmClientSelection {
  readonly client: LlmClient;
  /** Human-readable model label for progress messages. */
  readonly modelLabel: string;
}

/**
 * Build an LLM client, showing a model picker QuickPick for Copilot.
 * Returns undefined if the user cancels the picker.
 */
async function buildLlmClientWithPicker(
  provider: string,
  config: vscode.WorkspaceConfiguration,
  defaultLlmModel: string | undefined,
  secrets: vscode.SecretStorage,
): Promise<LlmClientSelection | undefined> {
  if (provider === "anthropic") {
    const apiKey = await getAnthropicApiKey(secrets);
    const configModel = config.get<string>("anthropicModel") || undefined;
    const model = configModel ?? defaultLlmModel;
    return {
      client: new AnthropicLlmClient({ apiKey, model }),
      modelLabel: model ?? "claude",
    };
  }

  // Copilot: list available models and let the user pick.
  const allModels = await vscode.lm.selectChatModels({});
  if (allModels.length === 0) {
    vscode.window.showErrorMessage(
      "No Copilot language models available. "
        + "Ensure GitHub Copilot is installed and signed in.",
    );
    return undefined;
  }

  // If only one model, skip the picker.
  if (allModels.length === 1) {
    const m = allModels[0]!;
    return {
      client: new CopilotLlmClient({ family: m.family }),
      modelLabel: m.name || m.family || m.id,
    };
  }

  // Build QuickPick items, pre-selecting the project default.
  interface ModelQuickPickItem extends vscode.QuickPickItem {
    family: string;
  }

  const items: ModelQuickPickItem[] = allModels.map((m) => ({
    label: m.name || m.family || m.id,
    description: m.family,
    detail: m.id,
    family: m.family,
    picked: defaultLlmModel
      ? (m.family === defaultLlmModel || m.id === defaultLlmModel || m.name === defaultLlmModel)
      : false,
  }));

  // Move the default to the top if found.
  if (defaultLlmModel) {
    const defaultIdx = items.findIndex((i) => i.picked);
    if (defaultIdx > 0) {
      const [item] = items.splice(defaultIdx, 1);
      items.unshift(item!);
    }
  }

  const picked = await vscode.window.showQuickPick(items, {
    title: "Select LLM model for extraction",
    placeHolder: defaultLlmModel
      ? `Project default: ${defaultLlmModel}`
      : "Choose a model",
  });

  if (!picked) return undefined; // User pressed Escape.

  return {
    client: new CopilotLlmClient({ family: picked.family }),
    modelLabel: picked.label,
  };
}

/**
 * Read the defaultLlmModel from the project's .orm-project.yaml if present.
 */
async function getDefaultLlmModel(): Promise<string | undefined> {
  const projectFiles = await vscode.workspace.findFiles(
    "**/.orm-project.yaml",
    "**/node_modules/**",
    1,
  );
  if (projectFiles.length === 0) return undefined;

  try {
    const bytes = await vscode.workspace.fs.readFile(projectFiles[0]!);
    const yaml = Buffer.from(bytes).toString("utf-8");
    const ps = new ProjectSerializer();
    const project = ps.deserialize(yaml);
    return project.settings.defaultLlmModel;
  } catch {
    return undefined;
  }
}

function buildSummary(
  result: DraftModelResult,
  todoCount: number = 0,
  noteCount: number = 0,
): string {
  const ots = result.model.objectTypes.length;
  const fts = result.model.factTypes.length;
  const applied = result.constraintProvenance.filter((c) => c.applied).length;

  const modelNote = result.modelUsed ? ` [${result.modelUsed}]` : "";
  let msg = `Extracted ${ots} object types, ${fts} fact types, ${applied} constraints${modelNote}.`;
  if (todoCount > 0 || noteCount > 0) {
    msg += ` ${todoCount} TODO(s), ${noteCount} NOTE(s) annotated.`;
  }
  return msg;
}
