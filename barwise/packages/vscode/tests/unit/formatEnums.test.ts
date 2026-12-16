/**
 * The editor's language-model tools list their formats by hand in
 * package.json -- the manifest is JSON, so it cannot read the registry --
 * while the CLI and the MCP server list whatever is registered. That made
 * the enum a must-agree copy with nothing holding it: a format registered
 * in @barwise/formats was reachable from two surfaces and refused by the
 * third's input schema (found adding Apache Ossie,
 * docs/specs/ossie-ontology-format.spec.md). These hold each enum to the
 * registry the extension populates, so adding a format fails here until
 * the manifest names it.
 */
import { registerCodeFormats } from "@barwise/code-analysis";
import { listExporters, listImporters } from "@barwise/core";
import { registerDbtFormats } from "@barwise/dbt";
import { registerStandardFormats } from "@barwise/formats";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

registerStandardFormats();
registerDbtFormats();
registerCodeFormats();

interface Tool {
  readonly name: string;
  readonly modelDescription?: string;
  readonly inputSchema?: { properties?: { format?: { enum?: readonly string[]; }; }; };
}

const manifest = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../package.json"), "utf-8"),
) as { contributes: { languageModelTools: readonly Tool[]; }; };

function formatEnum(tool: string): string[] {
  const found = manifest.contributes.languageModelTools.find((t) => t.name === tool);
  const values = found?.inputSchema?.properties?.format?.enum;
  if (!values) throw new Error(`${tool} declares no format enum`);
  return [...values].sort();
}

describe("language-model tool format enums", () => {
  it("barwise_import_model lists exactly the registered importers [adr:connector-packages#core-no-interop] [adr:connector-packages#explicit-registration]", () => {
    expect(formatEnum("barwise_import_model")).toEqual(listImporters().map((f) => f.name).sort());
  });

  it("barwise_export_model lists exactly the registered exporters [adr:connector-packages#core-no-interop] [adr:connector-packages#explicit-registration]", () => {
    expect(formatEnum("barwise_export_model")).toEqual(listExporters().map((f) => f.name).sort());
  });
});

describe("deprecation notices", () => {
  // A deprecated tool names its replacement in its description; the format
  // it names must be one barwise_export_model offers. MCP's generate_diagram
  // once named an 'svg' format no connector registers (barwise-0wa.ymj).
  const NOTICE = /DEPRECATED: Use barwise_export_model with format '([^']+)'/;
  // The whole entry, so a notice in userDescription or displayName counts.
  const deprecated = manifest.contributes.languageModelTools
    .filter((t) => /deprecated/i.test(JSON.stringify(t)))
    .map((t) => t.name);
  const replacements = Object.fromEntries(
    manifest.contributes.languageModelTools.flatMap((t) => {
      const format = NOTICE.exec(t.modelDescription ?? "")?.[1];
      return format === undefined ? [] : [[t.name, format]];
    }),
  );

  it("are on no tool: barwise_export_model cannot yet give schema's output", () => {
    // MCP's generate_schema points at export_model for DDL without
    // annotations; this export tool drops `options`, so it cannot (the
    // capability matrix's --surrogate-keys row). A notice added later must
    // be worded as NOTICE, and the test below then checks its format.
    expect(deprecated).toEqual(Object.keys(replacements));
    expect(replacements).toEqual({});
  });

  it("name a format barwise_export_model accepts", () => {
    for (const [tool, format] of Object.entries(replacements)) {
      expect(formatEnum("barwise_export_model"), tool).toContain(format);
    }
  });
});
