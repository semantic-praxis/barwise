/**
 * Tests for the validate_model tool.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { executeValidate } from "../../src/tools/validate.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(__dirname, "../fixtures");

describe("validate_model tool", () => {
  it("returns valid for a correct model file", () => {
    const result = executeValidate(`${fixtures}/simple.orm.yaml`);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.valid).toBe(true);
    expect(parsed.errorCount).toBe(0);
  });

  it("validates inline YAML content", () => {
    const yaml = readFileSync(`${fixtures}/simple.orm.yaml`, "utf-8");
    const result = executeValidate(yaml);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.valid).toBe(true);
  });

  it("returns errors for an invalid model", () => {
    // What the name says. This used to assert a THROW: the fixture has a
    // dangling player reference, the tool loaded strictly, and the
    // loader's error pre-empted the report -- so a caller asking "what
    // is wrong with this model" got one exception and no diagnostics,
    // and the test pinned that as correct (barwise-977).
    const parsed = JSON.parse(executeValidate(`${fixtures}/invalid.orm.yaml`).content[0]!.text);

    expect(parsed.valid).toBe(false);
    expect(parsed.errorCount).toBeGreaterThan(0);
    expect(parsed.errors.map((e: { ruleId: string; }) => e.ruleId))
      .toContain("structural/dangling-role-reference");
    // And the rest of the file is reported too, which is the point of
    // loading it at all rather than refusing it.
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });

  it("returns diagnostics with ruleId and message", () => {
    const result = executeValidate(`${fixtures}/simple.orm.yaml`);
    const parsed = JSON.parse(result.content[0]!.text);
    // Even valid models may have warnings.
    for (const w of parsed.warnings) {
      expect(w).toHaveProperty("ruleId");
      expect(w).toHaveProperty("message");
      expect(w).toHaveProperty("severity");
    }
  });

  it("returns content in MCP format", () => {
    const result = executeValidate(`${fixtures}/simple.orm.yaml`);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]!.type).toBe("text");
    expect(typeof result.content[0]!.text).toBe("string");
  });

  describe("project source", () => {
    const project = `${fixtures}/project/project.orm-project.yaml`;

    it("validates every domain when no domain is given", () => {
      const result = executeValidate(project);
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.domains).toHaveLength(2);
      expect(parsed.domains.map((d: { domain: string; }) => d.domain)).toEqual([
        "crm",
        "billing",
      ]);
      expect(parsed.valid).toBe(true);
      expect(parsed.project).toMatchObject({ valid: true, errorCount: 0 });
    });

    it("runs the project's cross-domain rules, as barwise validate does", () => {
      // A mapping to a context that is no domain: the CLI reports it and
      // exits 1; this tool validated each domain and called the project
      // valid (barwise-0wa.qh3).
      const result = executeValidate(`${fixtures}/project/unmapped-context.orm-project.yaml`);
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.domains.every((d: { valid: boolean; }) => d.valid)).toBe(true);
      expect(parsed.project.valid).toBe(false);
      expect(parsed.project.errors).toEqual([
        expect.objectContaining({
          ruleId: "project/mapping-target-context-missing",
          message: expect.stringContaining(`target context "nowhere"`),
        }),
      ]);
      expect(parsed.valid).toBe(false);
    });

    it("leaves the project rules out when one domain is chosen", () => {
      const result = executeValidate(
        `${fixtures}/project/unmapped-context.orm-project.yaml`,
        "crm",
      );
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.domain).toBe("crm");
      expect(parsed.project).toBeUndefined();
      expect(parsed.valid).toBe(true);
    });

    it("validates a single domain when domain is given", () => {
      const result = executeValidate(project, "crm");
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.domain).toBe("crm");
      expect(parsed.valid).toBe(true);
      expect(parsed.domains).toBeUndefined();
    });

    it("throws for an unknown domain, listing the available ones", () => {
      expect(() => executeValidate(project, "ghost")).toThrow(/crm, billing/);
    });

    it("validates a domain whose reference does not resolve, rather than dropping it", () => {
      // A domain that throws on deserialization used to land in the
      // assembly warnings and never be validated, so the tool answered
      // a different question than the caller asked (barwise-977). The
      // CLI has the same test against its own fixture; the capability
      // matrix puts validate at parity across the surfaces.
      const result = executeValidate(
        `${fixtures}/project/dangling-domain.orm-project.yaml`,
      );
      const parsed = JSON.parse(result.content[0]!.text);

      expect(parsed.valid).toBe(false);
      expect(parsed.domains[0].errors.map((e: { ruleId: string; }) => e.ruleId))
        .toContain("population/dangling-fact-type");
      expect(parsed.warnings ?? []).not.toContainEqual(
        expect.stringContaining("does not exist in the model"),
      );
    });

    it("carries assembly warnings alongside the single resolved domain", () => {
      const broken = `${fixtures}/project/broken.orm-project.yaml`;
      const result = executeValidate(broken);
      const parsed = JSON.parse(result.content[0]!.text);
      // A whole project answers in the `domains` form however many load,
      // so its project rules have one place (barwise-0wa.qh3).
      expect(parsed.domains).toHaveLength(1);
      expect(parsed.valid).toBe(true);
      expect(parsed.warnings).toBeDefined();
      expect(parsed.warnings[0]).toContain("ghost");
    });
  });

  it("formats a warning diagnostic with severity, ruleId, and message", () => {
    // A fact type with no constraints is a "warning"-severity completeness
    // finding (a missing definition is only "info" and never hits this).
    const yaml = `
orm_version: "1.0"
model:
  name: Warning Model
  object_types:
    - id: ot-a
      name: A
      kind: entity
      reference_mode: a_id
    - id: ot-b
      name: B
      kind: entity
      reference_mode: b_id
  fact_types:
    - id: ft-a-b
      name: A relates B
      roles:
        - id: r-a
          player: ot-a
          role_name: relates
        - id: r-b
          player: ot-b
          role_name: is related to
      readings:
        - "{0} relates {1}"
`;
    const result = executeValidate(yaml);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.warningCount).toBeGreaterThan(0);
    expect(parsed.warnings[0]).toMatchObject({ severity: "warning" });
    expect(parsed.warnings[0]).toHaveProperty("ruleId");
    expect(parsed.warnings[0]).toHaveProperty("message");
  });

  describe("file-object source", () => {
    it("accepts a { path } object", () => {
      const result = executeValidate({ path: `${fixtures}/simple.orm.yaml` });
      expect(JSON.parse(result.content[0]!.text).valid).toBe(true);
    });

    it("accepts a { content } object", () => {
      const yaml = readFileSync(`${fixtures}/simple.orm.yaml`, "utf-8");
      const result = executeValidate({ content: yaml });
      expect(JSON.parse(result.content[0]!.text).valid).toBe(true);
    });
  });
});
