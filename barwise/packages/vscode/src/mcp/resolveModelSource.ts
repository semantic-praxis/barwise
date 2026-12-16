/**
 * Source-resolution policy for the barwise Language Model Tools, kept
 * free of any `vscode` import so it is unit-testable. When a tool is
 * called without an explicit source, the VS Code glue gathers the model
 * files the editor currently exposes and this picks which one to act on.
 */

import type { SourceInput } from "@barwise/mcp";
import { isAbsolute, resolve } from "node:path";

export interface OpenModelContext {
  /** Paths of `.orm.yaml` files attached to the chat as references. */
  readonly referencedOrmFiles?: readonly string[];
  /** Path of the focused editor, if it is an `.orm.yaml` file. */
  readonly activeOrmFile?: string;
  /** Path of the model shown in the open diagram panel, if any. */
  readonly diagramModelPath?: string;
  /** Paths of visible `.orm.yaml` editors (open in a tab, not focused). */
  readonly visibleOrmFiles?: readonly string[];
}

/**
 * Resolve the model path from chat/editor/diagram context, in priority
 * order: a `.orm.yaml` attached as a chat reference (the user's most
 * explicit intent), then the focused `.orm.yaml` editor, then the model
 * shown in the open diagram panel, then any visible `.orm.yaml` editor.
 * The diagram fallback is what lets a tool resolve a source when the
 * diagram webview is the focused surface (so `activeTextEditor` is
 * undefined). Returns undefined when nothing is available.
 */
export function resolveOpenModel(ctx: OpenModelContext): string | undefined {
  return ctx.referencedOrmFiles?.[0]
    ?? ctx.activeOrmFile
    ?? ctx.diagramModelPath
    ?? ctx.visibleOrmFiles?.[0];
}

/**
 * Turn a resolved model path into the `source` a tool should act on. When
 * the path is open as a text document, return `{ path, content }` so the
 * tool sees the live editor buffer (unsaved edits included) rather than the
 * stale copy on disk; otherwise return just `{ path }`. `liveContent` looks
 * up the open document's text for a path, or returns undefined when it is
 * not open as text (e.g. a diagram-only model or an unopened reference).
 */
export function openModelSource(
  path: string | undefined,
  liveContent: (path: string) => string | undefined,
): SourceInput | undefined {
  if (path === undefined) return undefined;
  const content = liveContent(path);
  return content !== undefined ? { path, content } : { path };
}

/**
 * Resolve a directory a tool will write into. The extension host's
 * working directory is not the user's workspace, so a relative path
 * resolved the Node way would put files somewhere the user never chose
 * -- and silently, where a bad read at least fails with ENOENT. A
 * relative path is therefore taken against the workspace folder, and
 * refused when there is none.
 */
export function resolveWriteDir(dir: string, workspaceRoot: string | undefined): string {
  if (isAbsolute(dir)) return dir;
  if (workspaceRoot === undefined) {
    throw new Error(
      `"${dir}" is a relative path and no workspace folder is open to `
        + "resolve it against. Pass an absolute path.",
    );
  }
  return resolve(workspaceRoot, dir);
}

/**
 * The transcript text `barwise_import_transcript` was given: the text
 * itself, or the contents of the file it names (barwise-0wa.pte). The
 * tool's declaration has always said a file path works, and MCP reads one
 * with `readSource`, but this tool passed the argument straight to
 * extraction, so a path was extracted as a one-line transcript.
 *
 * A relative path is taken against the workspace folder, not the
 * extension host's working directory, for the reason `resolveWriteDir`
 * gives. An argument that names an existing file is that file. Anything
 * else is text, unless it is one word ending like a transcript file's name
 * (`.md`, `.txt` and the like): that is a path that is missing, and
 * extracting a model from the path's own words is the defect this guards,
 * so it is refused by name.
 */
export function transcriptText(
  input: string,
  workspaceRoot: string | undefined,
  readFile: (path: string) => string | undefined,
): string {
  const trimmed = input.trim();
  const path = isAbsolute(trimmed)
    ? trimmed
    : workspaceRoot !== undefined
    ? resolve(workspaceRoot, trimmed)
    : undefined;
  const contents = path !== undefined ? readFile(path) : undefined;
  if (contents !== undefined) return contents;
  if (TRANSCRIPT_FILE.test(trimmed)) {
    throw new Error(
      path !== undefined
        ? `No transcript file at ${path}. Pass the transcript text, or a path to an existing file.`
        : `"${trimmed}" is a relative path and no workspace folder is open to resolve it against. `
          + "Pass an absolute path, or the transcript text.",
    );
  }
  return input;
}

/** A single line ending like a transcript file's name. */
const TRANSCRIPT_FILE = /^\S+\.(md|markdown|txt|text|vtt|srt)$/i;
