import {
  type Diagnostic as OrmDiagnostic,
  type OrmModel,
  OrmYamlSerializer,
  ProjectSerializer,
  type RuleId,
  storeIds,
  ValidationEngine,
} from "@barwise/core";
import type { TextDocument } from "vscode-languageserver-textdocument";
import type { Connection } from "vscode-languageserver/node";
import { Diagnostic, DiagnosticSeverity } from "vscode-languageserver/node";
import { YamlSourceMap } from "./YamlSourceMap.js";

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

  constructor(connection: Connection) {
    this.connection = connection;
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
   * Validate a `.orm-project.yaml` manifest against the project schema and
   * send diagnostics. This checks the manifest's own structure (its domain
   * and mapping declarations) -- not the referenced domain models, which are
   * separate `.orm.yaml` documents validated in their own right. A malformed
   * manifest is reported as a single parse error at the top of the file.
   */
  validateProject(document: TextDocument): void {
    const diagnostics: Diagnostic[] = [];

    try {
      this.projectSerializer.deserialize(document.getText());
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
