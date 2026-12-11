/**
 * The palette's transcript import writes its draft to `<name>.orm.yaml`
 * beside the transcript, merging into a model already there. A file there
 * that does not read as a model used to be treated as a fresh import, so
 * the bare draft replaced it with no message (barwise-akb). The import now
 * reads the target before any model call and stops on a file it cannot
 * read, leaving it unchanged; the CLI refuses the same case (barwise-v01).
 *
 * `vscode` is mocked here; the mock covers only what the command reaches
 * before and at model selection.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const TRANSCRIPT = "/work/interview.md";
const TARGET = "/work/interview.orm.yaml";

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  readErrors: new Map<string, { code: string; message: string; }>(),
  written: [] as string[],
  errors: [] as string[],
  configRead: 0,
}));

vi.mock("vscode", () => ({
  window: {
    showOpenDialog: async () => [{ fsPath: "/work/interview.md" }],
    showErrorMessage: async (message: string) => {
      state.errors.push(message);
    },
    showWarningMessage: async () => undefined,
    showInformationMessage: async () => undefined,
  },
  workspace: {
    fs: {
      readFile: async (uri: { fsPath: string; }) => {
        const failure = state.readErrors.get(uri.fsPath);
        if (failure) throw Object.assign(new Error(failure.message), { code: failure.code });
        const text = state.files.get(uri.fsPath);
        if (text === undefined) {
          throw Object.assign(new Error(`${uri.fsPath} not found`), { code: "FileNotFound" });
        }
        return Buffer.from(text, "utf-8");
      },
      writeFile: async (uri: { fsPath: string; }) => {
        state.written.push(uri.fsPath);
      },
    },
    getConfiguration: () => {
      state.configRead += 1;
      return { get: () => undefined };
    },
    findFiles: async () => [],
  },
  // No Copilot models: once the import passes the target check it stops at
  // model selection, which is how a test sees that it got that far.
  lm: { selectChatModels: async () => [] },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
}));

const { ImportTranscriptCommand, readExistingTarget } = await import(
  "../../src/commands/ImportTranscriptCommand.js"
);

const model = [
  'orm_version: "1.0"',
  "model:",
  "  name: Interview",
  "  object_types:",
  "    - { id: ot-person, name: Person, kind: entity, reference_mode: person_id }",
  "",
].join("\n");

function run(): Promise<void> {
  return new ImportTranscriptCommand({} as never).execute();
}

beforeEach(() => {
  state.files.clear();
  state.readErrors.clear();
  state.written.length = 0;
  state.errors.length = 0;
  state.configRead = 0;
  state.files.set(TRANSCRIPT, "Every person has a person id.\n");
});

describe("transcript import and the file it would write", () => {
  it("stops before any model call when the target does not read as a model, and writes nothing", async () => {
    state.files.set(TARGET, "this: [is not, an ORM model\n");
    await run();

    expect(state.configRead).toBe(0);
    expect(state.written).toEqual([]);
    expect(state.errors).toHaveLength(1);
    expect(state.errors[0]).toContain("interview.orm.yaml exists but is not a readable ORM model");
    expect(state.errors[0]).toContain("left unchanged and nothing was extracted");
  });

  it("stops the same way when the target cannot be read at all", async () => {
    state.readErrors.set(TARGET, { code: "FileIsADirectory", message: "is a directory" });
    await run();

    expect(state.configRead).toBe(0);
    expect(state.written).toEqual([]);
    expect(state.errors[0]).toContain("(is a directory)");
  });

  it("goes on to model selection when there is no target", async () => {
    await run();

    expect(state.configRead).toBe(1);
    expect(state.written).toEqual([]);
    expect(state.errors).toEqual([
      expect.stringContaining("No Copilot language models available"),
    ]);
  });

  it("goes on to model selection when the target reads as a model", async () => {
    state.files.set(TARGET, model);
    await run();

    expect(state.configRead).toBe(1);
    expect(state.errors).toEqual([
      expect.stringContaining("No Copilot language models available"),
    ]);
  });
});

describe("readExistingTarget", () => {
  it("reads a model, and calls only a missing file absent", async () => {
    state.files.set(TARGET, model);
    const read = await readExistingTarget({ fsPath: TARGET } as never);
    expect(read.kind).toBe("model");
    if (read.kind === "model") expect(read.model.name).toBe("Interview");

    expect(await readExistingTarget({ fsPath: "/work/none.orm.yaml" } as never)).toEqual({
      kind: "absent",
    });
  });
});
