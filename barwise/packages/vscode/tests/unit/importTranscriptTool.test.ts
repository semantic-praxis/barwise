/**
 * `barwise_import_transcript` reads a file path as a file (barwise-0wa.pte).
 * Its declaration said a path works, as MCP's import_transcript does, but
 * the tool passed the argument straight to extraction, so a path was
 * extracted as a one-line transcript. Extraction is replaced here by a
 * recorder: the test is what text reaches it.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tools: new Map<string, { invoke: (options: { input: unknown; }, token: unknown) => unknown; }>(),
  extracted: [] as string[],
  workspaceFolders: undefined as { uri: { fsPath: string; }; }[] | undefined,
}));

vi.mock("vscode", () => ({
  lm: {
    registerTool: (
      name: string,
      tool: { invoke: (options: { input: unknown; }, token: unknown) => unknown; },
    ) => {
      state.tools.set(name, tool);
      return { dispose: () => {} };
    },
  },
  LanguageModelToolResult: class {
    constructor(readonly content: { value: string; }[]) {}
  },
  LanguageModelTextPart: class {
    constructor(readonly value: string) {}
  },
  window: { activeTextEditor: undefined },
  workspace: {
    getConfiguration: () => ({
      get: (key: string) => (key === "enableMcpServer" ? true : undefined),
    }),
    get workspaceFolders() {
      return state.workspaceFolders;
    },
    textDocuments: [],
  },
}));

// Extraction records its text and stops there: what happens after it is
// not this test's subject, and a fake result would have to track its shape.
vi.mock("@barwise/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@barwise/llm")>()),
  processTranscript: async (text: string) => {
    state.extracted.push(text);
    throw new Error(STOP);
  },
}));

const STOP = "extraction recorded";

const { registerLanguageModelTools } = await import("../../src/mcp/ToolRegistration.js");

function invoke(transcript: string): unknown {
  registerLanguageModelTools({ subscriptions: [] as { dispose: () => void; }[] } as never);
  return state.tools.get("barwise_import_transcript")!.invoke({ input: { transcript } }, {});
}

/** Invoke the tool; resolves once extraction has been reached. */
async function importTranscript(transcript: string): Promise<void> {
  await expect(invoke(transcript)).rejects.toThrow(STOP);
}

const TEXT = "Each customer places orders.\nEach order has one order number.";

describe("barwise_import_transcript", () => {
  beforeEach(() => {
    state.extracted.length = 0;
    state.workspaceFolders = undefined;
  });

  it("extracts from the file an absolute path names", async () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-transcript-"));
    writeFileSync(join(dir, "notes.md"), TEXT);
    await importTranscript(join(dir, "notes.md"));
    expect(state.extracted).toEqual([TEXT]);
  });

  it("takes a relative path against the workspace folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-transcript-"));
    writeFileSync(join(dir, "notes.md"), TEXT);
    state.workspaceFolders = [{ uri: { fsPath: dir } }];
    await importTranscript("notes.md");
    expect(state.extracted).toEqual([TEXT]);
  });

  it("extracts from text as given", async () => {
    await importTranscript(TEXT);
    expect(state.extracted).toEqual([TEXT]);
  });

  it("refuses a transcript file that is not there, rather than extracting from its name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-transcript-"));
    state.workspaceFolders = [{ uri: { fsPath: dir } }];
    await expect(invoke("missing.md")).rejects.toThrow(/No transcript file at .*missing\.md/);
    expect(state.extracted).toEqual([]);
  });
});
