import {
  assembleProject,
  type Diagnostic as OrmDiagnostic,
  type OrmModel,
  OrmYamlSerializer,
  type ProjectFile,
  projectFilePaths,
  projectRules,
  ProjectSerializer,
  type RuleId,
  storeIds,
  ValidationEngine,
} from "@barwise/core";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TextDocument } from "vscode-languageserver-textdocument";
import type { Connection } from "vscode-languageserver/node";
import { Diagnostic, DiagnosticSeverity } from "vscode-languageserver/node";
import { YamlSourceMap } from "./YamlSourceMap.js";

/** Reads a file a manifest references, by absolute path; throws when it cannot. */
export type ReadReferencedFile = (absolutePath: string) => string;

const readFromDisk: ReadReferencedFile = (path) => readFileSync(path, "utf-8");

const ZERO_RANGE = {
  start: { line: 0, character: 0 },
  end: { line: 0, character: 0 },
} as const;

/**
 * Provides diagnostics for .orm.yaml files by running the core
 * validation engine and mapping results to LSP diagnostics.
 *
 * Diagnostics are positioned at the YAML source location of the
 * affected model element using a source map built from the YAML AST.
 */
export class DiagnosticsProvider {
  private readonly connection: Connection;
  private readonly serializer = new OrmYamlSerializer();
  private readonly projectSerializer = new ProjectSerializer();
  private readonly validationEngine = new ValidationEngine();
  private readonly readFile: ReadReferencedFile;

  constructor(connection: Connection, readFile: ReadReferencedFile = readFromDisk) {
    this.connection = connection;
    this.readFile = readFile;
  }

  /**
   * Parse the document, run validation, and send diagnostics.
   */
  validate(document: TextDocument): void {
    const diagnostics: Diagnostic[] = [];
    const text = document.getText();

    try {
      const sourceMap = new YamlSourceMap(text);
      // Lenient for the reason the CLI and MCP validate paths are: a
      // dangling reference is a diagnostic to show in the editor, not
      // a reason to show nothing but a parse error (barwise-977).
      const { model, derivedAt } = this.serializer.migrate(text, { lenient: true });
      const ormDiagnostics = this.validationEngine.validate(model);
      // An id the file does not state is found by where its element sits
      // (decision 17); asked only when there is one, since it reads again.
      const unstoredAt = unstoredPaths(text, model);

      for (const d of ormDiagnostics) {
        // A 3.x file states the id the element had before the load replayed
        // it into 4.0's (iri-identity WS6), so that is the one its text holds.
        // A 2.0 file may state none for a constraint, whose id the load
        // derived; it is found where the load found it (barwise-7jq).
        const prior = model.priorIds?.get(d.elementId) ?? d.elementId;
        const path = unstoredAt.get(d.elementId) ?? derivedAt.get(prior);
        const pos = path !== undefined
          ? sourceMap.getPathPosition(path)
          : sourceMap.getPosition(prior);
        const range = pos
          ? {
            start: { line: pos.line, character: pos.character },
            end: { line: pos.line, character: pos.character },
          }
          : ZERO_RANGE;

        diagnostics.push({
          severity: mapSeverity(d.severity),
          range,
          message: d.message,
          source: diagnosticSource(d.ruleId),
        });
      }
    } catch (err) {
      // Deserialization error -- report as a parse error.
      diagnostics.push({
        severity: DiagnosticSeverity.Error,
        range: ZERO_RANGE,
        message: (err as Error).message,
        source: "barwise (parse)",
      });
    }

    this.connection.sendDiagnostics({
      uri: document.uri,
      diagnostics,
    });
  }

  /**
   * Validate a `.orm-project.yaml` manifest and send diagnostics: its own
   * structure against the project schema, then the project rules the CLI's
   * `validate` runs -- mapping contexts, product dependencies, namespaces
   * and imports (barwise-0wa.xeh). A malformed manifest is reported as a
   * single parse error at the top of the file.
   *
   * The rules read the domain and mapping files the manifest names, so
   * those are read from disk beside the manifest, which is why a manifest
   * that is not a file on disk gets the schema check alone. The domain
   * models' own diagnostics are not repeated here: each is a `.orm.yaml`
   * document validated in its own right. The rules name files, not places
   * in this one, so their diagnostics sit at the top of the file.
   */
  validateProject(document: TextDocument): void {
    const diagnostics: Diagnostic[] = [];
    const text = document.getText();

    try {
      this.projectSerializer.deserialize(text);
      if (document.uri.startsWith("file:")) {
        diagnostics.push(
          ...this.projectRuleDiagnostics(text, dirname(fileURLToPath(document.uri))),
        );
      }
    } catch (err) {
      diagnostics.push({
        severity: DiagnosticSeverity.Error,
        range: ZERO_RANGE,
        message: (err as Error).message,
        source: "barwise (project)",
      });
    }

    this.connection.sendDiagnostics({
      uri: document.uri,
      diagnostics,
    });
  }

  /**
   * A file the manifest names that cannot be read or parsed is an error,
   * as the CLI reports it; the rules then run over what did load, leniently
   * for the reason the CLI's are (a domain with a dangling reference still
   * counts toward the project).
   */
  private projectRuleDiagnostics(text: string, baseDir: string): Diagnostic[] {
    const { domainPaths, mappingPaths } = projectFilePaths(text);
    const read = (paths: readonly string[]) =>
      new Map<string, ProjectFile>(paths.map((path) => {
        try {
          return [path, { content: this.readFile(resolve(baseDir, path)) }];
        } catch (err) {
          return [path, { readError: (err as Error).message }];
        }
      }));
    const { project, problems } = assembleProject(
      text,
      { domains: read(domainPaths), mappings: read(mappingPaths) },
      { lenient: true },
    );
    return [
      ...problems.map((message) => ({
        severity: DiagnosticSeverity.Error,
        range: ZERO_RANGE,
        message,
        source: "barwise (project)",
      })),
      ...projectRules(project).map((d) => ({
        severity: mapSeverity(d.severity),
        range: ZERO_RANGE,
        message: d.message,
        source: diagnosticSource(d.ruleId),
      })),
    ];
  }
}

/** The LSP `source` of a diagnostic a core rule reported. */
export function diagnosticSource(ruleId: RuleId): string {
  return `barwise (${ruleId})`;
}

/**
 * Where each element the file gives no id sits, by its id. Only placement
 * depends on it, so a failure here places those diagnostics at the top of
 * the file rather than replacing every diagnostic with a parse error.
 */
function unstoredPaths(
  text: string,
  model: OrmModel,
): ReadonlyMap<string, readonly (string | number)[]> {
  try {
    // The model already loaded, so the file is not read twice per change.
    return new Map(storeIds(text, model).stored.map((s) => [s.id, s.path] as const));
  } catch {
    return new Map();
  }
}

function mapSeverity(
  severity: OrmDiagnostic["severity"],
): DiagnosticSeverity {
  switch (severity) {
    case "error":
      return DiagnosticSeverity.Error;
    case "warning":
      return DiagnosticSeverity.Warning;
    case "info":
      return DiagnosticSeverity.Information;
    default:
      return DiagnosticSeverity.Information;
  }
}
