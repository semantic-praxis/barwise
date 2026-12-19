/**
 * The palette's transcript import writes its draft to `<name>.orm.yaml`
 * beside the transcript, merging into a model already there. The ways it
 * wrote over a file it should have left alone (barwise-akb):
 *
 * - a target that did not read as a model was treated as a fresh import,
 *   and the bare draft replaced it with no message;
 * - a merge that changed nothing still re-serialized the target, dropping
 *   its comments and adding the draft's annotations (the CLI skips that
 *   write);
 * - once the target is read before the model call, a target created or
 *   edited during the extraction would be replaced by a write computed
 *   without it, so the write checks the file is still the one it read;
 * - an editor's unsaved edits to the target are not on disk, so the merge
 *   would leave them out; the import stops instead.
 *
 * `vscode` and the extraction are mocked here.
 */
import { OrmYamlSerializer } from "@barwise/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TRANSCRIPT = "/work/interview.md";
const TARGET = "/work/interview.orm.yaml";

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  readErrors: new Map<string, { code: string; message: string; }>(),
  written: new Map<string, string>(),
  errors: [] as string[],
  infos: [] as string[],
  configRead: 0,
  copilotModels: [] as { family: string; }[],
  extracted: "",
  duringExtraction: undefined as (() => void) | undefined,
  rejectAll: false,
  ambiguities: [] as { description: string; source_references: never[]; }[],
  dirty: [] as string[],
  logged: [] as string[],
  opened: [] as string[],
  shown: [] as { label: string; description?: string; picked?: boolean; }[],
  placeholders: [] as string[],
}));

vi.mock("vscode", () => ({
  window: {
    showOpenDialog: async () => [{ fsPath: "/work/interview.md" }],
    showErrorMessage: async (message: string) => {
      state.errors.push(message);
    },
    showWarningMessage: async () => undefined,
    showInformationMessage: async (message: string) => {
      state.infos.push(message);
    },
    showInputBox: async (options: { value: string; }) => options.value,
    withProgress: async (_options: unknown, task: () => Promise<unknown>) => task(),
    // Accept the pre-selected changes, as a user pressing Enter would.
    showQuickPick: async (
      items: { label: string; picked?: boolean; }[],
      options?: { placeHolder?: string; },
    ) => {
      state.shown = items;
      state.placeholders.push(options?.placeHolder ?? "");
      return state.rejectAll ? [] : items.filter((i) => i.picked);
    },
    showTextDocument: async () => undefined,
    createOutputChannel: () => ({
      appendLine: (line: string) => state.logged.push(line),
      show: () => undefined,
    }),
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
      writeFile: async (uri: { fsPath: string; }, bytes: Uint8Array) => {
        state.written.set(uri.fsPath, Buffer.from(bytes).toString("utf-8"));
      },
    },
    getConfiguration: () => {
      state.configRead += 1;
      return { get: () => undefined };
    },
    findFiles: async () => [],
    get textDocuments() {
      return state.dirty.map((fsPath) => ({ uri: { fsPath }, isDirty: true }));
    },
    openTextDocument: async (uri: { fsPath: string; }) => {
      state.opened.push(uri.fsPath);
      return {};
    },
  },
  lm: { selectChatModels: async () => state.copilotModels },
  ProgressLocation: { Notification: 15 },
  QuickPickItemKind: { Separator: -1 },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
}));

vi.mock("@barwise/llm", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  processTranscript: async () => {
    state.duringExtraction?.();
    return {
      model: new OrmYamlSerializer().deserialize(state.extracted),
      objectTypeProvenance: [],
      factTypeProvenance: [],
      subtypeProvenance: [],
      constraintProvenance: [],
      objectificationProvenance: [],
      ambiguities: state.ambiguities,
      warnings: [],
    };
  },
}));

const { ImportTranscriptCommand } = await import("../../src/commands/ImportTranscriptCommand.js");
const { readExistingTarget } = await import("../../src/commands/mergeImport.js");

function modelYaml(...types: string[]): string {
  return [
    'orm_version: "1.0"',
    "model:",
    "  name: interview",
    "  object_types:",
    ...types.map((t) =>
      `    - { id: ot-${t.toLowerCase()}, name: ${t}, kind: entity, reference_mode: ${t.toLowerCase()}_id }`
    ),
    "",
  ].join("\n");
}

function run(): Promise<void> {
  return new ImportTranscriptCommand({} as never).execute();
}

beforeEach(() => {
  state.shown = [];
  state.placeholders = [];
  state.files.clear();
  state.readErrors.clear();
  state.written.clear();
  state.errors.length = 0;
  state.infos.length = 0;
  state.configRead = 0;
  state.copilotModels = [{ family: "test" }];
  state.extracted = modelYaml("Person");
  state.duringExtraction = undefined;
  state.rejectAll = false;
  state.ambiguities = [];
  state.dirty = [];
  state.logged.length = 0;
  state.opened.length = 0;
  state.files.set(TRANSCRIPT, "Every person has a person id.\n");
});

describe("a target the import cannot read", () => {
  it("stops before any model call when the target does not read as a model, and writes nothing", async () => {
    state.files.set(TARGET, "this: [is not, an ORM model\n");
    await run();

    expect(state.configRead).toBe(0);
    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors).toHaveLength(1);
    expect(state.errors[0]).toContain("interview.orm.yaml is not a readable ORM model");
    expect(state.errors[0]).toContain("left unchanged and nothing was extracted");
  });

  it("stops the same way when the target cannot be read at all", async () => {
    state.readErrors.set(TARGET, { code: "FileIsADirectory", message: "is a directory" });
    await run();

    expect(state.configRead).toBe(0);
    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors[0]).toContain("could not be read (is a directory)");
  });

  it("stops when the target cannot be read for lack of permission", async () => {
    state.readErrors.set(TARGET, { code: "NoPermissions", message: "permission denied" });
    await run();

    expect(state.configRead).toBe(0);
    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors[0]).toContain("could not be read (permission denied)");
  });

  it("stops when the target has unsaved changes in an editor", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.dirty = [TARGET];
    await run();

    expect(state.configRead).toBe(0);
    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors[0]).toContain("interview.orm.yaml has unsaved changes in an editor");
  });
});

describe("a target the import can read", () => {
  it("writes the draft when there is no target", async () => {
    await run();

    expect(state.errors).toEqual([]);
    expect(state.written.get(TARGET)).toContain("name: Person");
  });

  it("writes the draft over an empty target", async () => {
    state.files.set(TARGET, "\n");
    await run();

    expect(state.errors).toEqual([]);
    expect(state.written.get(TARGET)).toContain("name: Person");
  });

  it("writes the merge when the extraction adds to the target", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.extracted = modelYaml("Person", "Order");
    await run();

    expect(state.errors).toEqual([]);
    expect(state.written.get(TARGET)).toContain("name: Order");
  });

  it("says in the review that the merge adds the draft's comments", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.extracted = modelYaml("Person", "Order");
    await run();

    expect(state.placeholders[0]).toContain(
      "and adds the extraction's TODO and NOTE comments.",
    );
  });

  it("lists the changes in review order, each level under its separator", async () => {
    // Customer is removed (breaking) and Order added (safe). The order
    // itself is core's reviewOrder, tested there; this pins the list the
    // user sees: a separator per level, removals left unticked.
    state.files.set(TARGET, modelYaml("Person", "Customer"));
    state.extracted = modelYaml("Person", "Order");
    await run();

    expect(state.shown.map((i) => i.label)).toEqual([
      "Breaking changes",
      expect.stringContaining("Object type: Customer"),
      "Safe changes",
      expect.stringContaining("Object type: Order"),
    ]);
    // Removals start unticked; additions start ticked.
    expect(state.shown.map((i) => i.picked)).toEqual([undefined, false, undefined, true]);
  });

  it("leaves the target unwritten when the extraction changes nothing", async () => {
    const original = `# the analyst's own note\n${modelYaml("Person")}`;
    state.files.set(TARGET, original);
    await run();

    expect(state.infos).toContain("No changes detected -- existing model is up to date.");
    expect([...state.written.keys()]).toEqual([]);
    expect(state.opened).toEqual([TARGET]);
  });

  it("still reports what the extraction found when there is nothing to write", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.ambiguities = [{ description: "Is a person id ever reused?", source_references: [] }];
    await run();

    expect([...state.written.keys()]).toEqual([]);
    expect(state.infos.some((m) => m.startsWith("Extracted"))).toBe(true);
    expect(state.logged).toContain("  - Is a person id ever reused?");
  });

  it("leaves the target unwritten when the user rejects every change", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.extracted = modelYaml("Person", "Order");
    state.rejectAll = true;
    await run();

    expect(state.infos).toContain("All changes rejected -- keeping existing model.");
    expect([...state.written.keys()]).toEqual([]);
  });

  it("does not write a draft over a target created during the extraction", async () => {
    state.duringExtraction = () => state.files.set(TARGET, modelYaml("Invoice"));
    await run();

    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors).toEqual([
      expect.stringContaining("interview.orm.yaml changed while the transcript was being imported"),
    ]);
  });

  it("does not write a merge over a target edited during the extraction", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.extracted = modelYaml("Person", "Order");
    state.duringExtraction = () => state.files.set(TARGET, modelYaml("Person", "Invoice"));
    await run();

    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors[0]).toContain("changed while the transcript was being imported");
  });

  it("says so when the target is removed during the extraction", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    state.extracted = modelYaml("Person", "Order");
    state.duringExtraction = () => state.files.delete(TARGET);
    await run();

    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors).toEqual([
      expect.stringContaining(
        "interview.orm.yaml was removed while the transcript was being imported",
      ),
    ]);
  });

  it("names the reason when the target cannot be read at the write", async () => {
    state.duringExtraction = () =>
      state.readErrors.set(TARGET, { code: "NoPermissions", message: "permission denied" });
    await run();

    expect([...state.written.keys()]).toEqual([]);
    expect(state.errors).toEqual([
      expect.stringContaining("interview.orm.yaml could not be read (permission denied)"),
    ]);
  });
});

describe("readExistingTarget", () => {
  it("reads a model, and calls only a missing file absent", async () => {
    state.files.set(TARGET, modelYaml("Person"));
    const read = await readExistingTarget({ fsPath: TARGET } as never);
    expect(read.kind).toBe("model");
    if (read.kind === "model") expect(read.model.name).toBe("interview");

    expect(await readExistingTarget({ fsPath: "/work/none.orm.yaml" } as never)).toEqual({
      kind: "absent",
    });
  });

  it("gives a readable reason when the failure is not an Error", async () => {
    vi.spyOn(OrmYamlSerializer.prototype, "migrate").mockImplementationOnce(() => {
      throw "bad document";
    });
    state.files.set(TARGET, modelYaml("Person"));
    expect(await readExistingTarget({ fsPath: TARGET } as never)).toEqual({
      kind: "unreadable",
      reason: "is not a readable ORM model (bad document)",
    });
  });
});
