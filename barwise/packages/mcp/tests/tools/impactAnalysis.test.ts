/**
 * Tests for the impact_analysis tool.
 */
import { OrmYamlSerializer } from "@barwise/core";
import { hashModel, type LineageManifest } from "@barwise/core/lineage";
import * as fs from "node:fs";
import * as os from "node:os";
import { dirname, resolve } from "node:path";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { executeImpactAnalysis } from "../../src/tools/impactAnalysis.js";
import { writeManifest } from "../workspace/manifestFixture.js";
import { usePrivateCwd } from "../workspace/privateCwd.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(__dirname, "../fixtures");

// The inline-source fallback reads the cwd: a private one, so another test
// file cleaning up the shared package directory cannot remove this manifest.
const ws = usePrivateCwd();

describe("impact_analysis tool", () => {
  let tempDir: string;
  const serializer = new OrmYamlSerializer();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "barwise-mcp-impact-"));
  });

  afterEach(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("returns no affected artifacts when element not in manifest", () => {
    const modelPath = path.join(tempDir, "test.orm.yaml");
    fs.copyFileSync(`${fixtures}/simple.orm.yaml`, modelPath);

    const yaml = fs.readFileSync(modelPath, "utf-8");
    const model = serializer.deserialize(yaml);
    const modelHash = hashModel(model);

    const manifest: LineageManifest = {
      version: 2,
      sourceModel: "test.orm.yaml",
      sourceModelHash: modelHash,
      exports: [
        {
          artifact: "schema.sql",
          format: "ddl",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [],
        },
      ],
    };

    writeManifest(tempDir, manifest);

    const elementId = "Customer";
    const result = executeImpactAnalysis(modelPath, elementId);
    const parsed = JSON.parse(result.content[0]!.text);

    expect(parsed.changedElement).toBe(elementId);
    expect(parsed.affectedArtifacts).toHaveLength(0);
  });

  it("returns affected artifacts when element referenced", () => {
    const modelPath = path.join(tempDir, "test.orm.yaml");
    fs.copyFileSync(`${fixtures}/simple.orm.yaml`, modelPath);

    const yaml = fs.readFileSync(modelPath, "utf-8");
    const model = serializer.deserialize(yaml);
    const modelHash = hashModel(model);

    const elementId = "Customer";

    const manifest: LineageManifest = {
      version: 2,
      sourceModel: "test.orm.yaml",
      sourceModelHash: modelHash,
      exports: [
        {
          artifact: "schema.sql",
          format: "ddl",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [
            {
              elementId,
              elementType: "EntityType",
              elementName: "Customer",
            },
          ],
        },
        {
          artifact: "models/game.sql",
          format: "dbt",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [
            {
              elementId,
              elementType: "EntityType",
              elementName: "Customer",
            },
          ],
        },
        {
          artifact: "models/player.sql",
          format: "dbt",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [
            {
              elementId: "Supplier",
              elementType: "EntityType",
              elementName: "Supplier",
            },
          ],
        },
      ],
    };

    writeManifest(tempDir, manifest);

    const result = executeImpactAnalysis(modelPath, elementId);
    const parsed = JSON.parse(result.content[0]!.text);

    expect(parsed.changedElement).toBe(elementId);
    expect(parsed.affectedArtifacts).toHaveLength(2);

    const artifactNames = parsed.affectedArtifacts.map((a: { artifact: string; }) => a.artifact);
    expect(artifactNames).toContain("schema.sql");
    expect(artifactNames).toContain("models/game.sql");
    expect(artifactNames).not.toContain("models/player.sql");

    const schemaSql = parsed.affectedArtifacts.find((a: { artifact: string; }) =>
      a.artifact === "schema.sql"
    );
    expect(schemaSql.format).toBe("ddl");
    expect(schemaSql.relationship).toContain("derived from entity type Customer");
  });

  it("works with inline YAML content", () => {
    const yaml = fs.readFileSync(`${fixtures}/simple.orm.yaml`, "utf-8");
    const model = serializer.deserialize(yaml);
    const modelHash = hashModel(model);

    const elementId = "Customer";

    const manifest: LineageManifest = {
      version: 2,
      sourceModel: "test.orm.yaml",
      sourceModelHash: modelHash,
      exports: [
        {
          artifact: "schema.sql",
          format: "ddl",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [
            {
              elementId,
              elementType: "EntityType",
              elementName: "Customer",
            },
          ],
        },
      ],
    };

    writeManifest(ws.dir(), manifest);

    const result = executeImpactAnalysis(yaml, elementId);
    const parsed = JSON.parse(result.content[0]!.text);

    expect(parsed.changedElement).toBe(elementId);
    expect(parsed.affectedArtifacts).toHaveLength(1);
  });

  it("handles different element types correctly", () => {
    const modelPath = path.join(tempDir, "test.orm.yaml");
    fs.copyFileSync(`${fixtures}/simple.orm.yaml`, modelPath);

    const yaml = fs.readFileSync(modelPath, "utf-8");
    const model = serializer.deserialize(yaml);
    const modelHash = hashModel(model);

    // Both ids are absent from the fixture on purpose: an id the loaded
    // model does not hold is read as a 4.0 id, which is the branch this
    // test reaches (core's lineage40.test.ts pins it directly).
    const constraintId = "Each_Customer_has_some_Name";
    const valueTypeId = "Status";

    const manifest: LineageManifest = {
      version: 2,
      sourceModel: "test.orm.yaml",
      sourceModelHash: modelHash,
      exports: [
        {
          artifact: "schema.sql",
          format: "ddl",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [
            {
              elementId: constraintId,
              elementType: "Constraint",
              elementName: "Each Customer has some Name",
            },
          ],
        },
        {
          artifact: "types/status.avsc",
          format: "avro",
          exportedAt: "2026-03-06T12:00:00Z",
          modelHash,
          sources: [
            {
              elementId: valueTypeId,
              elementType: "ValueType",
              elementName: "Status",
            },
          ],
        },
      ],
    };

    writeManifest(tempDir, manifest);

    // Test constraint impact
    const constraintResult = executeImpactAnalysis(modelPath, constraintId);
    const constraintParsed = JSON.parse(constraintResult.content[0]!.text);
    expect(constraintParsed.affectedArtifacts).toHaveLength(1);
    expect(constraintParsed.affectedArtifacts[0].relationship).toContain("states constraint");

    // Test value type impact
    const valueTypeResult = executeImpactAnalysis(modelPath, valueTypeId);
    const valueTypeParsed = JSON.parse(valueTypeResult.content[0]!.text);
    expect(valueTypeParsed.affectedArtifacts).toHaveLength(1);
    expect(valueTypeParsed.affectedArtifacts[0].relationship).toContain("uses value type");
  });

  it("returns content in MCP format", () => {
    const modelPath = path.join(tempDir, "test.orm.yaml");
    fs.copyFileSync(`${fixtures}/simple.orm.yaml`, modelPath);

    const yaml = fs.readFileSync(modelPath, "utf-8");
    const model = serializer.deserialize(yaml);
    const modelHash = hashModel(model);

    const manifest: LineageManifest = {
      version: 2,
      sourceModel: "test.orm.yaml",
      sourceModelHash: modelHash,
      exports: [],
    };

    writeManifest(tempDir, manifest);

    const result = executeImpactAnalysis(modelPath, "Customer");

    expect(result.content).toHaveLength(1);
    expect(result.content[0]!.type).toBe("text");
    expect(typeof result.content[0]!.text).toBe("string");
    expect(() => JSON.parse(result.content[0]!.text)).not.toThrow();
  });

  // iri-identity 6a: with a path, only that model's exports; inline, every
  // export holding the id, each naming its model.
  it("reads one model's exports given a path, and names each export's model inline", () => {
    const exportOf = (artifact: string, sourceModel: string | undefined) => ({
      artifact,
      format: "ddl",
      exportedAt: "2026-10-29T00:00:00Z",
      modelHash: "h",
      sources: [{
        elementId: "ot-customer",
        elementType: "EntityType" as const,
        elementName: "Customer",
      }],
      ...(sourceModel !== undefined ? { sourceModel } : {}),
    });

    const modelPath = path.join(tempDir, "a.orm.yaml");
    fs.copyFileSync(`${fixtures}/simple.orm.yaml`, modelPath);
    // b's file is there, so its export is b's and is skipped; were it
    // gone, the export would be read as a renamed model's.
    fs.copyFileSync(`${fixtures}/simple.orm.yaml`, path.join(tempDir, "b.orm.yaml"));
    // Version 1: the model is format 1.0, so its exports recorded 3.x ids,
    // which impact matches by the model's 3.x id (6e).
    const manifest = {
      version: 1 as const,
      sourceModel: "b.orm.yaml",
      sourceModelHash: "h",
      exports: [exportOf("a.sql", "a.orm.yaml"), exportOf("b.sql", "b.orm.yaml")],
    };
    writeManifest(tempDir, manifest);
    const byPath = JSON.parse(executeImpactAnalysis(modelPath, "ot-customer").content[0]!.text);
    expect(byPath.affectedArtifacts.map((a: { artifact: string; }) => a.artifact)).toEqual([
      "a.sql",
    ]);

    // Inline there is no model to read 3.x ids through, so the id is a 4.0
    // id, held by exports a 4.0 build wrote (version 2).
    writeManifest(ws.dir(), {
      ...manifest,
      version: 2,
      exports: manifest.exports.map((e) => ({
        ...e,
        sources: e.sources.map((s) => ({ ...s, elementId: "Customer" })),
      })),
    });
    const yaml = fs.readFileSync(`${fixtures}/simple.orm.yaml`, "utf-8");
    const inline = JSON.parse(executeImpactAnalysis(yaml, "Customer").content[0]!.text);
    expect(inline.affectedArtifacts.map((a: { sourceModel: string; }) => a.sourceModel)).toEqual([
      "a.orm.yaml",
      "b.orm.yaml",
    ]);
  });

  it("finds by an id a 3.x file states the export that recorded its 4.0 id (6e)", () => {
    const modelPath = path.join(tempDir, "shop.orm.yaml");
    fs.writeFileSync(
      modelPath,
      `orm_version: "3.0"
model:
  name: Shop
  object_types:
    - { id: ot-1, name: Customer, kind: entity, reference_mode: nr }
`,
    );
    writeManifest(tempDir, {
      version: 2,
      sourceModel: "shop.orm.yaml",
      sourceModelHash: "h",
      exports: [{
        artifact: "a.sql",
        format: "ddl",
        exportedAt: "2026-11-04T00:00:00Z",
        modelHash: "h",
        sources: [{ elementId: "Customer", elementType: "EntityType", elementName: "Customer" }],
        sourceModel: "shop.orm.yaml",
      }],
    });
    const report = JSON.parse(executeImpactAnalysis(modelPath, "ot-1").content[0]!.text);
    expect(report.affectedArtifacts.map((a: { artifact: string; }) => a.artifact)).toEqual([
      "a.sql",
    ]);
    expect(report.exportsBefore40).toEqual([]);
    expect(report).not.toHaveProperty("modelDidNotLoad");

    // A model that does not load is said to have not loaded (Copilot, on 6e).
    fs.writeFileSync(modelPath, "model: [not a model\n");
    const unloaded = JSON.parse(executeImpactAnalysis(modelPath, "ot-1").content[0]!.text);
    expect(unloaded.modelDidNotLoad).toBe(true);
  });

  describe("by name (barwise-5m9)", () => {
    const LINES = `orm_version: "4.0"
model:
  name: Shop
  object_types:
    - { id: Order_Line, name: Order Line, kind: entity, reference_mode: nr }
    - { id: Line_Item, name: Line Item, kind: entity, reference_mode: nr }
  fact_types:
    - id: Line_Entry
      name: Line Item
      roles:
        - { id: Line_Entry.line, player: Order_Line, role_name: is listed }
      readings: ["{0} is listed"]
`;
    const withManifest = () => {
      const modelPath = path.join(tempDir, "shop.orm.yaml");
      fs.writeFileSync(modelPath, LINES);
      writeManifest(tempDir, {
        version: 2,
        sourceModel: "shop.orm.yaml",
        sourceModelHash: "h",
        exports: [{
          artifact: "schema.sql",
          format: "ddl",
          exportedAt: "2026-12-11T00:00:00Z",
          modelHash: "h",
          sources: [{
            elementId: "Order_Line",
            elementType: "EntityType",
            elementName: "Order Line",
          }],
          sourceModel: "shop.orm.yaml",
        }],
      });
      return modelPath;
    };

    it("reads a name with a space as its element's id", () => {
      const modelPath = withManifest();
      const report = JSON.parse(executeImpactAnalysis(modelPath, "Order Line").content[0]!.text);
      expect(report.changedElement).toBe("Order_Line");
      expect(report.affectedArtifacts.map((a: { artifact: string; }) => a.artifact)).toEqual([
        "schema.sql",
      ]);
    });

    it("refuses a reference no element has, rather than reporting no impact", () => {
      const modelPath = withManifest();
      expect(() => executeImpactAnalysis(modelPath, "Order Lien")).toThrow(
        'No element in the model has the id or name "Order Lien".',
      );
    });

    it("refuses a name two elements have, naming their ids", () => {
      const modelPath = withManifest();
      expect(() => executeImpactAnalysis(modelPath, "Line Item")).toThrow(
        '"Line Item" names more than one element; pass one of their ids: Line_Item, Line_Entry.',
      );
    });

    it("refuses an unknown reference with no manifest too", () => {
      const modelPath = path.join(tempDir, "shop.orm.yaml");
      fs.writeFileSync(modelPath, LINES);
      expect(() => executeImpactAnalysis(modelPath, "Order Lien")).toThrow("Order Lien");
    });
  });
});
