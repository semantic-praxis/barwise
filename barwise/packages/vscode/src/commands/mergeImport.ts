/**
 * Importing onto a model already at the import's target
 * (`docs/specs/vscode-import-merge.spec.md`): read the target, review the
 * incoming changes one by one, and merge what the user accepts. The
 * transcript import was the first to do this (barwise-akb); the dbt and
 * code imports share it, so every palette import treats an existing model
 * the same way.
 */

import {
  countComments,
  CURRENT_ORM_VERSION,
  type OrmModel,
  OrmYamlSerializer,
} from "@barwise/core";
import {
  type BreakingLevel,
  deltaLabel,
  diffModels,
  MERGE_DIFF_OPTIONS,
  mergeAndValidate,
  type ModelDelta,
  reviewOrder,
  type SynonymCandidate,
} from "@barwise/core/diff";
import * as path from "node:path";
import * as vscode from "vscode";

const serializer = new OrmYamlSerializer();

/** What an import reads from, in the words its messages use. */
export interface ImportSource {
  /** "the transcript", "the dbt project". */
  readonly name: string;
  /** What the review lists: "extracted changes", "imported changes". */
  readonly changes: string;
  /** What the stop messages call the text not written: "the draft", "the import". */
  readonly output: string;
  /** What writing the model adds to the file beyond the model, if anything. */
  readonly adds?: string;
}

/** The merge left the existing model as it was. */
const NOTHING_TO_WRITE = Symbol("nothing to write");

/**
 * What sits where the draft will be written. An unreadable target's
 * reason is a predicate on the file's name: "<name> <reason>".
 */
export type ExistingTarget =
  | { readonly kind: "absent"; }
  | {
    readonly kind: "model";
    readonly model: OrmModel;
    readonly text: string;
    /** The `orm_version` the file states. */
    readonly from: string;
    /** The 2.0 `is_preferred` flags the read dropped (`MigrationNote`). */
    readonly droppedFlags: number;
  }
  | { readonly kind: "unreadable"; readonly reason: string; };

type ModelTarget = Extract<ExistingTarget, { kind: "model"; }>;

/**
 * Read the import's target. Only a missing or empty file counts as absent:
 * any other read failure (a directory, a permission error), a file that
 * does not deserialize, and a file with unsaved edits in an editor are
 * unreadable, because the import would otherwise write over something it
 * never looked at. Before barwise-akb a failed read of either kind was
 * treated as a fresh import.
 */
export async function readExistingTarget(uri: vscode.Uri): Promise<ExistingTarget> {
  // The merge reads the disk; a dirty buffer's edits would be left out of
  // it and then conflict with the file written under them.
  if (vscode.workspace.textDocuments.some((d) => d.uri.fsPath === uri.fsPath && d.isDirty)) {
    return { kind: "unreadable", reason: "has unsaved changes in an editor" };
  }
  let bytes: Uint8Array;
  try {
    bytes = await vscode.workspace.fs.readFile(uri);
  } catch (err) {
    // vscode.FileSystemError.FileNotFound carries this code; checked by
    // value so the test's vscode mock need not reproduce the class.
    if ((err as { code?: unknown; }).code === "FileNotFound") return { kind: "absent" };
    return { kind: "unreadable", reason: `could not be read (${errorText(err)})` };
  }
  const text = Buffer.from(bytes).toString("utf-8");
  // An empty file holds nothing to protect; one made to choose the
  // location is a fresh import.
  if (text.trim() === "") return { kind: "absent" };
  try {
    const read = serializer.migrate(text);
    const droppedFlags = read.notes.filter((n) => n.kind === "flag-dropped").length;
    return { kind: "model", model: read.model, text, from: read.from, droppedFlags };
  } catch (err) {
    return { kind: "unreadable", reason: `is not a readable ORM model (${errorText(err)})` };
  }
}

/**
 * Whether two reads of the target saw the same file, byte for byte. A
 * missing file and an empty one are one state on purpose: neither holds
 * anything a write could lose.
 */
function sameTarget(before: ExistingTarget, after: ExistingTarget): boolean {
  if (before.kind === "model" && after.kind === "model") return before.text === after.text;
  return before.kind === "absent" && after.kind === "absent";
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function breakingIcon(level: BreakingLevel): string {
  switch (level) {
    case "breaking":
      return "$(warning)";
    case "caution":
      return "$(info)";
    case "safe":
      return "$(check)";
  }
}

/**
 * Build a map from delta index to synonym annotation text. Each delta
 * that participates in a synonym candidate gets a note like
 * "Possible rename: see added Client" or "Possible rename: see removed Customer".
 */
function buildSynonymNotes(
  candidates: readonly SynonymCandidate[],
  items: { delta: ModelDelta; index: number; }[],
): Map<number, string> {
  const notes = new Map<string, string>();
  const indexSet = new Set(items.map((item) => item.index));

  for (const candidate of candidates) {
    if (indexSet.has(candidate.removedIndex)) {
      const existing = notes.get(String(candidate.removedIndex));
      const note = `Possible rename: see added "${candidate.addedName}"`;
      notes.set(
        String(candidate.removedIndex),
        existing ? `${existing}; ${note}` : note,
      );
    }
    if (indexSet.has(candidate.addedIndex)) {
      const existing = notes.get(String(candidate.addedIndex));
      const note = `Possible rename: see removed "${candidate.removedName}"`;
      notes.set(
        String(candidate.addedIndex),
        existing ? `${existing}; ${note}` : note,
      );
    }
  }

  // Convert to numeric keys.
  const result = new Map<number, string>();
  for (const [key, value] of notes) {
    result.set(Number(key), value);
  }
  return result;
}

/**
 * Diff the existing model against the incoming one and present a
 * fact-by-fact review. Returns the merged model to write;
 * NOTHING_TO_WRITE when there was no change or every change was
 * rejected; or undefined on a cancel or a failed merge. The unchanged
 * cases used to return the existing model, which was then
 * re-serialized over the user's file, dropping its comments and adding
 * the draft's annotations; the CLI already skips that write.
 */
async function mergeIntoExisting(
  existing: ModelTarget,
  incomingModel: OrmModel,
  source: ImportSource,
): Promise<OrmModel | typeof NOTHING_TO_WRITE | undefined> {
  const existingModel = existing.model;
  const diff = diffModels(existingModel, incomingModel, MERGE_DIFF_OPTIONS);
  if (!diff.hasChanges) {
    vscode.window.showInformationMessage(
      "No changes detected -- existing model is up to date.",
    );
    return NOTHING_TO_WRITE;
  }

  // The actionable deltas in review order: breaking, caution, safe. The
  // CLI walks the same order (reviewOrder), so the two surfaces agree.
  const actionableDeltas = reviewOrder(diff).map((index) => ({
    delta: diff.deltas[index]!,
    index,
  }));

  // Review loop: allows the user to re-review if validation fails.
  while (true) {
    const accepted = await reviewDeltas(
      actionableDeltas,
      diff.synonymCandidates,
      source,
      writeCost(existing, source),
    );
    if (accepted === undefined) return undefined; // Cancelled.

    if (accepted.size === 0) {
      vscode.window.showInformationMessage(
        "All changes rejected -- keeping existing model.",
      );
      return NOTHING_TO_WRITE;
    }

    const result = mergeAndValidate(
      existingModel,
      incomingModel,
      diff,
      accepted,
    );

    if (result.model === null) {
      // Merge threw -- unrecoverable without different selections.
      vscode.window.showErrorMessage(
        `Merge failed: ${result.diagnostics.map((e) => e.message).join("; ")}`,
      );
      return undefined;
    }

    if (!result.isValid) {
      const errorSummary = result.diagnostics
        .map((e) => e.message)
        .join("\n");
      const choice = await vscode.window.showWarningMessage(
        `Merged model has structural issues:\n${errorSummary}`,
        "Write Anyway",
        "Review Again",
      );
      if (choice === "Write Anyway") {
        return result.model;
      }
      if (choice === "Review Again") {
        continue; // Loop back to reviewDeltas.
      }
      // Dismissed or Escape -- cancel.
      return undefined;
    }

    return result.model;
  }
}

/**
 * Show a multi-select QuickPick where each item is one element-level
 * change. Items arrive in review order (breaking, then caution, then
 * safe; core's reviewOrder) and a separator opens each level.
 * Synonym candidates are annotated on the relevant items. Items are
 * pre-selected for additions and modifications. Returns the set of
 * accepted delta indices, or undefined if cancelled.
 */
async function reviewDeltas(
  items: { delta: ModelDelta; index: number; }[],
  synonymCandidates: readonly SynonymCandidate[],
  source: ImportSource,
  cost: string,
): Promise<Set<number> | undefined> {
  interface DeltaQuickPickItem extends vscode.QuickPickItem {
    deltaIndex: number;
  }

  // Build a lookup from delta index to synonym annotations.
  const synonymNotes = buildSynonymNotes(synonymCandidates, items);

  const separatorLabels: Record<BreakingLevel, string> = {
    breaking: "Breaking changes",
    caution: "Caution",
    safe: "Safe changes",
  };

  // Build the QuickPick items, opening each level with a separator.
  const quickPickItems: (DeltaQuickPickItem | vscode.QuickPickItem)[] = [];
  let currentLevel: BreakingLevel | undefined;

  for (const { delta, index } of items) {
    if (delta.breakingLevel !== currentLevel) {
      currentLevel = delta.breakingLevel;
      quickPickItems.push({
        label: separatorLabels[currentLevel],
        kind: vscode.QuickPickItemKind.Separator,
      });
    }
    const icon = breakingIcon(delta.breakingLevel);
    const label = deltaLabel(delta);
    const synonymNote = synonymNotes.get(index);
    const changeSummary = delta.changeDescriptions.length > 0
      ? delta.changeDescriptions.join("; ")
      : undefined;
    const detail = synonymNote
      ? [changeSummary, synonymNote].filter(Boolean).join(" | ")
      : changeSummary;

    quickPickItems.push({
      label: `${icon} ${label}`,
      description: `${delta.kind} - ${delta.breakingLevel}`,
      detail,
      deltaIndex: index,
      // Pre-select additions and modifications; leave removals unchecked
      // so the user has to actively confirm deletions.
      picked: delta.kind === "added" || delta.kind === "modified",
    } as DeltaQuickPickItem);
  }

  const picked = await vscode.window.showQuickPick(
    quickPickItems as DeltaQuickPickItem[],
    {
      canPickMany: true,
      title: `Review ${source.changes} (uncheck to reject)`,
      placeHolder: `Grouped by risk level. ${cost} Confirm your selections.`,
    },
  );

  if (!picked) return undefined; // User pressed Escape.

  return new Set(
    picked
      .filter((item): item is DeltaQuickPickItem => "deltaIndex" in item)
      .map((item) => item.deltaIndex),
  );
}

/**
 * What writing the merge does to the file. The merged model is written by
 * the serializer, so the whole file is rewritten even when nothing else
 * is lost: an older format becomes the current one, every comment goes,
 * and so does each 2.0 flag the read could not place (the CLI's merge
 * does the same). Said in the review, so accepting is a choice made
 * knowing it. The version and the flags come from the core read, not
 * from the text, so the review and the write agree on what the file is.
 */
function writeCost(
  existing: ModelTarget,
  source: ImportSource,
): string {
  const comments = countComments(existing.text);
  const older = existing.from !== CURRENT_ORM_VERSION;
  const parts = [
    older ? `writes the file as format ${CURRENT_ORM_VERSION}` : "rewrites the whole file",
    ...(comments > 0 ? [`drops its ${countOf(comments, "comment")}`] : []),
    ...(existing.droppedFlags > 0
      ? [
        `drops ${
          countOf(existing.droppedFlags, "is_preferred flag")
        } the 2.0 reader could not place`,
      ]
      : []),
    ...(source.adds === undefined ? [] : [source.adds]),
  ];
  const last = parts.pop()!;
  return `Accepting ${parts.length === 0 ? last : `${parts.join(", ")} and ${last}`}.`;
}

function countOf(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * Write an imported model to `outputUri`: as is when nothing is there,
 * merged through the review when a model is, and not at all when the
 * target cannot be read, the review is cancelled or leaves the model as it
 * was, or the file changed while the review was open. Opens the target
 * unless the import stopped. Every palette import writes through here.
 *
 * @param options.existing - The target as the caller already read it: the
 *   transcript import reads it before its paid model call, so a file it
 *   must leave alone stops the import before the call is made.
 * @param options.render - The text to write for a model; the serializer's
 *   when absent. The transcript import annotates the draft.
 */
export async function writeImport(
  outputUri: vscode.Uri,
  imported: OrmModel,
  source: ImportSource,
  options: {
    readonly existing?: ExistingTarget;
    readonly render?: (model: OrmModel) => string;
  } = {},
): Promise<"written" | "merged" | "unchanged" | "stopped"> {
  const name = path.basename(outputUri.fsPath);
  const existing = options.existing ?? await readExistingTarget(outputUri);
  if (existing.kind === "unreadable") {
    vscode.window.showErrorMessage(
      `${name} ${existing.reason}, so it was left unchanged and ${source.output} was not written. `
        + "Save, fix or move the file, then import again.",
    );
    return "stopped";
  }
  const final = existing.kind === "model"
    ? await mergeIntoExisting(existing, imported, source)
    : imported;
  if (final === undefined) return "stopped";

  if (final !== NOTHING_TO_WRITE) {
    // The review can stay open for a while; a target created or edited
    // meanwhile would be replaced by a merge that never saw it.
    const current = await readExistingTarget(outputUri);
    if (!sameTarget(existing, current)) {
      vscode.window.showErrorMessage(
        current.kind === "unreadable"
          ? `${name} ${current.reason}, so it was left unchanged and ${source.output} was not written; import again.`
          : current.kind === "absent"
          ? `${name} was removed while ${source.name} was being imported, so the merge was not written; import again.`
          : `${name} changed while ${source.name} was being imported. `
            + `It was left unchanged and ${source.output} was not written; import again.`,
      );
      return "stopped";
    }
    const text = options.render ? options.render(final) : serializer.serialize(final);
    await vscode.workspace.fs.writeFile(outputUri, Buffer.from(text, "utf-8"));
  }

  const doc = await vscode.workspace.openTextDocument(outputUri);
  await vscode.window.showTextDocument(doc);
  if (final === NOTHING_TO_WRITE) return "unchanged";
  return existing.kind === "model" ? "merged" : "written";
}
