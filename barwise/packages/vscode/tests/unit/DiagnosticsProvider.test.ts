/**
 * Unit tests for DiagnosticsProvider.
 *
 * Tests the diagnostic mapping logic without requiring a running VS Code
 * instance. We mock the LSP Connection and construct TextDocument objects
 * directly from the vscode-languageserver-textdocument package.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
import { DiagnosticsProvider } from "../../src/server/DiagnosticsProvider.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadFixture(name: string): string {
  return readFileSync(resolve(__dirname, "..", "fixtures", name), "utf-8");
}

function makeDocument(content: string, uri = "file:///test/model.orm.yaml"): TextDocument {
  return TextDocument.create(uri, "orm-yaml", 1, content);
}

function makeMockConnection() {
  return {
    sendDiagnostics: vi.fn(),
  };
}

describe("DiagnosticsProvider", () => {
  let connection: ReturnType<typeof makeMockConnection>;
  let provider: DiagnosticsProvider;

  beforeEach(() => {
    connection = makeMockConnection();
    // DiagnosticsProvider expects a Connection, but we only use sendDiagnostics.
    provider = new DiagnosticsProvider(connection as never);
  });

  it("sends diagnostics for a valid model", () => {
    const doc = makeDocument(loadFixture("simple.orm.yaml"));
    provider.validate(doc);

    expect(connection.sendDiagnostics).toHaveBeenCalledOnce();
    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    expect(call.uri).toBe(doc.uri);
    // A valid simple model should have no errors (may have warnings).
    const errors = call.diagnostics.filter(
      (d: { severity: number; }) => d.severity === 1, // DiagnosticSeverity.Error
    );
    expect(errors).toHaveLength(0);
  });

  it("sends error diagnostics for a model with dangling references", () => {
    const doc = makeDocument(loadFixture("invalid.orm.yaml"));
    provider.validate(doc);

    expect(connection.sendDiagnostics).toHaveBeenCalledOnce();
    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    // The dangling role player is a validation error at its fact type, not
    // a parse error at line 0: the editor loads leniently, as the CLI and
    // MCP validate paths do (barwise-977). A strict load throws here, and
    // the catch block's parse error would satisfy a count of errors alone
    // (barwise-1000).
    const dangling = call.diagnostics.filter(
      (d: { source: string; }) => d.source === "barwise (structural/dangling-role-reference)",
    );
    expect(dangling).toHaveLength(1);
    expect(dangling[0].severity).toBe(1); // Error
    expect(dangling[0].message).toContain("ot-nonexistent");
    // ft-broken is at line 12 (0-indexed) in the fixture.
    expect(dangling[0].range.start.line).toBe(12);
    expect(
      call.diagnostics.filter((d: { source: string; }) => d.source === "barwise (parse)"),
    ).toHaveLength(0);
  });

  it("sends a parse error for malformed YAML", () => {
    const doc = makeDocument("{{{{not valid yaml at all");
    provider.validate(doc);

    expect(connection.sendDiagnostics).toHaveBeenCalledOnce();
    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    expect(call.diagnostics).toHaveLength(1);
    expect(call.diagnostics[0].severity).toBe(1); // Error
    expect(call.diagnostics[0].source).toBe("barwise (parse)");
  });

  it("includes the rule ID in the source field", () => {
    const doc = makeDocument(loadFixture("invalid.orm.yaml"));
    provider.validate(doc);

    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    for (const d of call.diagnostics) {
      expect(d.source).toMatch(/^barwise \(/);
    }
  });

  it("maps severity levels correctly", () => {
    // The invalid fixture should produce at least errors.
    const doc = makeDocument(loadFixture("invalid.orm.yaml"));
    provider.validate(doc);

    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    for (const d of call.diagnostics) {
      // DiagnosticSeverity: Error=1, Warning=2, Information=3
      expect([1, 2, 3]).toContain(d.severity);
    }
  });

  it("positions diagnostics at the affected YAML element, not line 0", () => {
    // A fixture whose errors are all validation errors, with known lines.
    // (invalid.orm.yaml also loads now, leniently; its dangling role player
    // is positioned in the test above.)
    const doc = makeDocument(loadFixture("validation-errors.orm.yaml"));
    provider.validate(doc);

    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    const errors = call.diagnostics.filter(
      (d: { severity: number; }) => d.severity === 1,
    );
    expect(errors.length).toBeGreaterThan(0);

    // The constraint error references ft-has-age which contains an
    // internal uniqueness constraint pointing at a role from another
    // fact type. ft-has-age is at line 30 (0-indexed) in the fixture. The
    // fixture is 3.x, replayed at load, so the message names the role
    // r-person-name by its 4.0 id, and the position is found by the id the
    // file states (iri-identity WS6).
    const constraintError = errors.find((d: { message: string; }) =>
      d.message.includes("Person_has_Name.has")
    );
    expect(constraintError).toBeDefined();
    expect(constraintError.range.start.line).toBeGreaterThan(0);
    expect(constraintError.range.start.line).toBe(30);
  });

  it("positions a constraint across fact types at its own line, not its host's", () => {
    // orm-format-3, Open decision 9: the diagnostic is located by the
    // constraint's id, so the editor points at the constraint wherever the
    // file nests it.
    const yaml = [
      `orm_version: "1.0"`,
      `model:`,
      `  name: "Spans"`,
      `  object_types:`,
      `    - id: "ot-person"`,
      `      name: "Person"`,
      `      kind: "entity"`,
      `      reference_mode: "id"`,
      `    - id: "ot-name"`,
      `      name: "Name"`,
      `      kind: "value"`,
      `  fact_types:`,
      `    - id: "ft-has-name"`,
      `      name: "Person has Name"`,
      `      roles:`,
      `        - id: "r-person-name"`,
      `          player: "ot-person"`,
      `          role_name: "has"`,
      `        - id: "r-name"`,
      `          player: "ot-name"`,
      `          role_name: "is of"`,
      `      readings:`,
      `        - "{0} has {1}"`,
      `      constraints:`,
      `        - type: "internal_uniqueness"`,
      `          roles: ["r-person-name"]`,
      `        - id: "c-subset"`, // line 26 (0-indexed)
      `          type: "subset"`,
      `          subset_roles: ["r-person-name"]`,
      `          superset_roles: ["r-person-name", "r-name"]`,
      ``,
    ].join("\n");
    provider.validate(makeDocument(yaml));

    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    const subset = call.diagnostics.find((d: { source: string; }) =>
      d.source === "barwise (constraint/subset-arity-mismatch)"
    );
    expect(subset).toBeDefined();
    expect(subset.range.start.line).toBe(26);
  });

  it("positions a constraint whose id a 2.0 file left to the load at its own line", () => {
    // barwise-7jq: the loader derives the subset's id from its content, so
    // no line of the file holds it, and the diagnostic used to fall back
    // to line 0. The constraint before it has no id either, so a placement
    // that counted only stated ids would land one line off.
    const yaml = [
      `orm_version: "2.0"`,
      `model:`,
      `  name: "Spans"`,
      `  object_types:`,
      `    - id: "ot-person"`,
      `      name: "Person"`,
      `      kind: "entity"`,
      `      reference_mode: "id"`,
      `    - id: "ot-name"`,
      `      name: "Name"`,
      `      kind: "value"`,
      `  fact_types:`,
      `    - id: "ft-has-name"`,
      `      name: "Person has Name"`,
      `      roles:`,
      `        - id: "r-person-name"`,
      `          player: "ot-person"`,
      `          role_name: "has"`,
      `        - id: "r-name"`,
      `          player: "ot-name"`,
      `          role_name: "is of"`,
      `      readings:`,
      `        - "{0} has {1}"`,
      `      constraints:`,
      `        - type: "internal_uniqueness"`,
      `          roles: ["r-person-name"]`,
      `        - type: "subset"`, // line 26 (0-indexed)
      `          subset_roles: ["r-person-name"]`,
      `          superset_roles: ["r-person-name", "r-name"]`,
      ``,
    ].join("\n");
    provider.validate(makeDocument(yaml));

    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    const subset = call.diagnostics.find((d: { source: string; }) =>
      d.source === "barwise (constraint/subset-arity-mismatch)"
    );
    expect(subset).toBeDefined();
    expect(subset.range.start.line).toBe(26);
  });

  it("falls back to line 0 for parse errors", () => {
    const doc = makeDocument("{{{{not valid yaml");
    provider.validate(doc);

    const call = connection.sendDiagnostics.mock.calls[0]![0]!;
    expect(call.diagnostics[0].range.start.line).toBe(0);
    expect(call.diagnostics[0].range.start.character).toBe(0);
  });

  describe("validateProject", () => {
    const projectUri = "file:///test/project.orm-project.yaml";

    function makeProjectDoc(content: string): TextDocument {
      return TextDocument.create(projectUri, "orm-project", 1, content);
    }

    /** A domain model with one entity type, as its own file. */
    const domain = (name: string, entity: string) =>
      [
        `orm_version: "1.0"`,
        `model:`,
        `  name: "${name}"`,
        `  object_types:`,
        `    - id: "ot-${entity.toLowerCase()}"`,
        `      name: "${entity}"`,
        `      kind: "entity"`,
        `      reference_mode: "${entity.toLowerCase()}_id"`,
      ].join("\n");
    const mapping = (source: string, target: string) =>
      [
        `format_version: "1.0"`,
        `mapping:`,
        `  source_context: "${source}"`,
        `  target_context: "${target}"`,
        `  pattern: "anticorruption_layer"`,
        `  entity_mappings:`,
        `    - source_object_type: "Customer"`,
        `      target_object_type: "Account"`,
      ].join("\n");
    /** The files beside the manifest, by absolute path; any other path is missing. */
    const onDisk = (files: Record<string, string>) => (path: string): string => {
      const content = files[path];
      if (content === undefined) throw new Error(`ENOENT: no such file, open '${path}'`);
      return content;
    };
    const fixtureFiles = {
      "/test/domains/crm.orm.yaml": domain("CRM", "Customer"),
      "/test/domains/billing.orm.yaml": domain("Billing", "Account"),
    };
    const withMapping = (path: string) =>
      loadFixture("project.orm-project.yaml") + `\n  mappings:\n    - path: "${path}"\n`;

    it("sends no diagnostics for a valid manifest", () => {
      const doc = makeProjectDoc(withMapping("./mappings/crm-billing.map.yaml"));
      provider = new DiagnosticsProvider(
        connection as never,
        onDisk({
          ...fixtureFiles,
          "/test/mappings/crm-billing.map.yaml": mapping("crm", "billing"),
        }),
      );
      provider.validateProject(doc);

      expect(connection.sendDiagnostics).toHaveBeenCalledOnce();
      const call = connection.sendDiagnostics.mock.calls[0]![0]!;
      expect(call.uri).toBe(projectUri);
      expect(call.diagnostics).toHaveLength(0);
    });

    it("reports a schema error for a manifest missing its name", () => {
      const doc = makeProjectDoc("project:\n  domains: []\n");
      provider.validateProject(doc);

      const call = connection.sendDiagnostics.mock.calls[0]![0]!;
      expect(call.diagnostics).toHaveLength(1);
      expect(call.diagnostics[0].severity).toBe(1); // Error
      expect(call.diagnostics[0].source).toBe("barwise (project)");
      expect(call.diagnostics[0].range.start.line).toBe(0);
    });

    it("runs the project rules: a mapping that names a missing context is reported (barwise-0wa.xeh)", () => {
      provider = new DiagnosticsProvider(
        connection as never,
        onDisk({
          ...fixtureFiles,
          "/test/mappings/crm-warehouse.map.yaml": mapping("crm", "warehouse"),
        }),
      );
      provider.validateProject(makeProjectDoc(withMapping("./mappings/crm-warehouse.map.yaml")));

      const call = connection.sendDiagnostics.mock.calls[0]![0]!;
      expect(call.diagnostics).toEqual([
        {
          severity: 1, // Error
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          message: 'Context mapping "./mappings/crm-warehouse.map.yaml" references target context '
            + '"warehouse" which is not a domain in the project.',
          source: "barwise (project/mapping-target-context-missing)",
        },
      ]);
    });

    it("reports a referenced file it cannot read, and runs the rules over the rest", () => {
      provider = new DiagnosticsProvider(
        connection as never,
        onDisk({ "/test/domains/crm.orm.yaml": domain("CRM", "Customer") }),
      );
      provider.validateProject(makeProjectDoc(loadFixture("project.orm-project.yaml")));

      const call = connection.sendDiagnostics.mock.calls[0]![0]!;
      expect(call.diagnostics).toHaveLength(1);
      expect(call.diagnostics[0].severity).toBe(1);
      expect(call.diagnostics[0].source).toBe("barwise (project)");
      expect(call.diagnostics[0].message).toContain("./domains/billing.orm.yaml");
    });

    it("checks only the schema of a manifest that is not a file on disk", () => {
      const read = vi.fn(onDisk(fixtureFiles));
      provider = new DiagnosticsProvider(connection as never, read);
      const doc = TextDocument.create(
        "untitled:project.orm-project.yaml",
        "orm-project",
        1,
        withMapping("./mappings/crm-warehouse.map.yaml"),
      );
      provider.validateProject(doc);

      expect(connection.sendDiagnostics.mock.calls[0]![0]!.diagnostics).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    });

    it("reports a parse error for malformed manifest YAML", () => {
      const doc = makeProjectDoc("{{{{not valid yaml at all");
      provider.validateProject(doc);

      const call = connection.sendDiagnostics.mock.calls[0]![0]!;
      expect(call.diagnostics).toHaveLength(1);
      expect(call.diagnostics[0].source).toBe("barwise (project)");
    });
  });
});
