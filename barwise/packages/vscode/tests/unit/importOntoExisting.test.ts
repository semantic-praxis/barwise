/**
 * The palette's dbt and code imports write `<name>.orm.yaml` beside the
 * project. A model already there used to be replaced with no question;
 * now it is merged through the transcript import's review
 * (`docs/specs/vscode-import-merge.spec.md`, barwise-pks), and a target
 * that cannot be read, has unsaved edits, or changes during the review is
 * left alone. `vscode`, the dbt import and the code importer are mocked.
 */
import { OrmYamlSerializer } from "@barwise/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const PROJECT = "/work/shop";
const TARGET = "/work/shop.orm.yaml";

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  written: new Map<string, string>(),
  errors: [] as string[],
  infos: [] as string[],
  dirty: [] as string[],
  opened: [] as string[],
  reviewTitles: [] as string[],
  reviewPlaceholders: [] as string[],
  imported: "",
  rejectAll: false,
  cancelReview: false,
  duringReview: undefined as (() => void) | undefined,
}));

vi.mock("vscode", () => ({
  window: {
    showOpenDialog: async () => [{ fsPath: PROJECT }],
    showErrorMessage: async (message: string) => {
      state.errors.push(message);
    },
    showWarningMessage: async () => undefined,
    showInformationMessage: async (message: string) => {
      state.infos.push(message);
    },
    showInputBox: async (options: { value: string; }) => options.value,
    withProgress: async (_o: unknown, task: (p: { report: () => void; }) => Promise<unknown>) =>
      task({ report: () => undefined }),
    showQuickPick: async (
      items: { label: string; picked?: boolean; }[],
      options: { canPickMany?: boolean; title?: string; placeHolder?: string; },
    ) => {
      // The code import's "use a guiding model?" question.
      if (!options.canPickMany) return { label: "No" };
      state.reviewTitles.push(options.title ?? "");
      state.reviewPlaceholders.push(options.placeHolder ?? "");
      state.duringReview?.();
      if (state.cancelReview) return undefined;
      return state.rejectAll ? [] : items.filter((i) => i.picked);
    },
    showTextDocument: async () => undefined,
    createOutputChannel: () => ({ appendLine: () => undefined, show: () => undefined }),
  },
  workspace: {
    fs: {
      readFile: async (uri: { fsPath: string; }) => {
        const text = state.files.get(uri.fsPath);
        if (text === undefined) {
          throw Object.assign(new Error(`${uri.fsPath} not found`), { code: "FileNotFound" });
        }
        return Buffer.from(text, "utf-8");
      },
      writeFile: async (uri: { fsPath: string; }, bytes: Uint8Array) => {
        state.written.set(uri.fsPath, Buffer.from(bytes).toString("utf-8"));
      },
      stat: async (uri: { fsPath: string; }) => {
        if (uri.fsPath.endsWith("/dbt_project.yml") || state.files.has(uri.fsPath)) return {};
        throw Object.assign(new Error(`${uri.fsPath} not found`), { code: "FileNotFound" });
      },
    },
    getConfiguration: () => ({ get: () => undefined }),
    findFiles: async () => [{ fsPath: `${PROJECT}/models/schema.yml` }],
    get textDocuments() {
      return state.dirty.map((fsPath) => ({ uri: { fsPath }, isDirty: true }));
    },
    openTextDocument: async (uri: { fsPath: string; }) => {
      state.opened.push(uri.fsPath);
      return {};
    },
  },
  ProgressLocation: { Notification: 15 },
  QuickPickItemKind: { Separator: -1 },
  RelativePattern: class {},
  Uri: {
    file: (fsPath: string) => ({ fsPath }),
    joinPath: (base: { fsPath: string; }, ...parts: string[]) => ({
      fsPath: [base.fsPath, ...parts].join("/"),
    }),
  },
}));

const read = (yaml: string) => new OrmYamlSerializer().deserialize(yaml);

vi.mock("@barwise/dbt", () => ({
  importDbtProject: () => ({ model: read(state.imported), report: { entries: [] } }),
  annotateDbtYaml: (text: string) => text,
  registerDbtFormats: () => undefined,
}));
vi.mock("@barwise/code-analysis", () => ({ registerCodeFormats: () => undefined }));
vi.mock("@barwise/formats", () => ({ registerStandardFormats: () => undefined }));
vi.mock("@barwise/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getImporter: () => ({
    parseAsync: async () => ({ model: read(state.imported), confidence: "high", warnings: [] }),
  }),
}));

const { ImportDbtCommand } = await import("../../src/commands/ImportDbtCommand.js");
const { ImportCodeCommand } = await import("../../src/commands/ImportCodeCommand.js");

function modelYaml(...types: string[]): string {
  return [
    'orm_version: "4.0"',
    "model:",
    "  name: shop",
    "  object_types:",
    ...types.map((t) =>
      `    - { id: ${t}, name: ${t}, kind: entity, reference_mode: ${t.toLowerCase()}_id }`
    ),
    "",
  ].join("\n");
}

const typesIn = (yaml: string) => read(yaml).objectTypes.map((o) => o.name).sort();

const commands = [
  ["dbt", () => new ImportDbtCommand().execute()],
  ["TypeScript", () => new ImportCodeCommand("typescript").execute()],
] as const;

beforeEach(() => {
  state.files.clear();
  state.written.clear();
  state.errors = [];
  state.infos = [];
  state.dirty = [];
  state.opened = [];
  state.reviewTitles = [];
  state.reviewPlaceholders = [];
  state.rejectAll = false;
  state.cancelReview = false;
  state.duringReview = undefined;
  state.imported = modelYaml("Customer", "Order");
  state.files.set(`${PROJECT}/models/schema.yml`, "version: 2\n");
});

describe.each(commands)("the %s import onto its target", (_label, run) => {
  it("writes the imported model when there is no target", async () => {
    await run();
    expect(typesIn(state.written.get(TARGET)!)).toEqual(["Customer", "Order"]);
    expect(state.reviewTitles).toEqual([]);
    expect(state.opened).toEqual([TARGET]);
  });

  it("merges into a model already there, keeping what the import did not find", async () => {
    state.files.set(TARGET, modelYaml("Customer", "Supplier"));
    await run();
    // Supplier is a removal, unselected by default, so it stays.
    expect(typesIn(state.written.get(TARGET)!)).toEqual(["Customer", "Order", "Supplier"]);
    expect(state.reviewTitles).toEqual(["Review imported changes (uncheck to reject)"]);
    expect(state.infos.some((m) => m.startsWith("Merged the accepted changes into shop.orm.yaml.")))
      .toBe(
        true,
      );
  });

  it("says in the review that a target's comments are dropped", async () => {
    state.files.set(TARGET, `# Owned by finance.\n${modelYaml("Customer")}`);
    await run();
    expect(state.reviewPlaceholders[0]).toContain("drops its 1 comment");
  });

  it("says in the review that the whole file is rewritten, even with nothing to drop", async () => {
    state.files.set(TARGET, modelYaml("Customer"));
    await run();
    expect(state.reviewPlaceholders[0]).toContain("Accepting rewrites the whole file.");
  });

  it("names the format a 3.0 target is rewritten as, read from the core loader", async () => {
    state.files.set(
      TARGET,
      modelYaml("Customer").replace('orm_version: "4.0"', 'orm_version: "3.0"'),
    );
    await run();
    expect(state.reviewPlaceholders[0]).toContain("Accepting writes the file as format 4.0.");
  });

  it("leaves the target alone when every change is rejected", async () => {
    state.files.set(TARGET, modelYaml("Supplier"));
    state.rejectAll = true;
    await run();
    expect(state.written.has(TARGET)).toBe(false);
    expect(state.opened).toEqual([TARGET]);
    expect(state.infos.some((m) => m.startsWith("Imported"))).toBe(false);
  });

  it("writes nothing when the review is cancelled", async () => {
    state.files.set(TARGET, modelYaml("Supplier"));
    state.cancelReview = true;
    await run();
    expect(state.written.has(TARGET)).toBe(false);
    expect(state.opened).toEqual([]);
  });

  it("leaves a target that is not a model alone, and says why", async () => {
    state.files.set(TARGET, "just: notes\n");
    await run();
    expect(state.written.has(TARGET)).toBe(false);
    expect(state.errors[0]).toMatch(/^shop\.orm\.yaml is not a readable ORM model/);
  });

  it("leaves a target with unsaved edits alone", async () => {
    state.files.set(TARGET, modelYaml("Supplier"));
    state.dirty = [TARGET];
    await run();
    expect(state.written.has(TARGET)).toBe(false);
    expect(state.errors[0]).toContain("has unsaved changes in an editor");
  });

  it("writes nothing when the target is removed during the review, and says so", async () => {
    state.files.set(TARGET, modelYaml("Supplier"));
    state.duringReview = () => state.files.delete(TARGET);
    await run();
    expect(state.written.has(TARGET)).toBe(false);
    expect(state.errors[0]).toContain("was removed while the");
  });

  it("writes nothing when the target changes during the review", async () => {
    state.files.set(TARGET, modelYaml("Supplier"));
    state.duringReview = () => state.files.set(TARGET, modelYaml("Supplier", "Warehouse"));
    await run();
    expect(state.written.has(TARGET)).toBe(false);
    expect(state.errors[0]).toContain("changed while the");
  });
});
