/**
 * Tests for the verbalize_model tool.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeVerbalize } from "../../src/tools/verbalize.js";
import { usePrivateCwd } from "../workspace/privateCwd.js";

// A file-based model spills into a cache dir next to it, so each test
// works on its own copy of the fixture.
const ws = usePrivateCwd();

afterEach(() => {
  delete process.env.BARWISE_MCP_INLINE_LIMIT;
});

describe("verbalize_model tool", () => {
  it("returns verbalizations for a model file", () => {
    const result = executeVerbalize(ws.fixture("simple.orm.yaml"));
    expect(result.content[0]!.text).toContain("Customer");
    expect(result.content[0]!.text).toContain("Name");
  });

  // The CLI's layout, so `barwise verbalize` and verbalize_model print the
  // same text (barwise-j82): MCP once joined every reading flat.
  it("indents a fact type's constraint readings under its readings, as the CLI does", () => {
    const lines = executeVerbalize(ws.fixture("simple.orm.yaml")).content[0]!.text.split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "Customer has Name",
      "Name is of Customer",
      "  Each Customer has at most one Name.",
      "  Each Customer has at least one Name.",
    ]);
  });

  it("indents the constraint readings of one chosen fact type too", () => {
    const text = executeVerbalize(ws.fixture("simple.orm.yaml"), "Customer has Name")
      .content[0]!.text;
    expect(text).toBe(
      "Customer has Name\nName is of Customer\n"
        + "  Each Customer has at most one Name.\n  Each Customer has at least one Name.",
    );
  });

  it("filters by fact type name", () => {
    const result = executeVerbalize(
      ws.fixture("simple.orm.yaml"),
      "Customer has Name",
    );
    expect(result.content[0]!.text).toContain("Customer");
  });

  it("returns message for nonexistent fact type", () => {
    const result = executeVerbalize(
      ws.fixture("simple.orm.yaml"),
      "Nonexistent Fact Type",
    );
    expect(result.content[0]!.text).toContain("No fact type found");
  });

  it("treats an empty fact type as none, since a model sends it for an unset field", () => {
    const whole = executeVerbalize(ws.fixture("simple.orm.yaml"));
    expect(executeVerbalize(ws.fixture("simple.orm.yaml"), "")).toEqual(whole);
    // VS Code forwards a model's null unvalidated (barwise-jto).
    expect(executeVerbalize(ws.fixture("simple.orm.yaml"), null as unknown as string))
      .toEqual(whole);
  });

  it("returns content in MCP format", () => {
    const result = executeVerbalize(ws.fixture("simple.orm.yaml"));
    expect(result.content).toHaveLength(1);
    expect(result.content[0]!.type).toBe("text");
  });

  it("returns category counts in summary mode", () => {
    const result = executeVerbalize(
      ws.fixture("simple.orm.yaml"),
      undefined,
      "summary",
    );
    const text = result.content[0]!.text;
    expect(text).toContain("Verbalization summary");
    expect(text).toContain("reading(s)");
    // Summary mode never spills.
    expect(text).not.toContain("Full content written to:");
  });

  it("appends counterexamples when requested", () => {
    const result = executeVerbalize(
      ws.fixture("simple.orm.yaml"),
      undefined,
      "full",
      true,
    );
    const text = result.content[0]!.text;
    expect(text).toContain("Counterexamples (what the constraints rule out):");
    expect(text).toContain("Rules out:");
  });

  it("omits counterexamples by default", () => {
    const result = executeVerbalize(ws.fixture("simple.orm.yaml"));
    expect(result.content[0]!.text).not.toContain("Counterexamples (");
  });

  it("spills full output to a file when large", () => {
    process.env.BARWISE_MCP_INLINE_LIMIT = "50";
    const result = executeVerbalize(ws.fixture("simple.orm.yaml"));
    const text = result.content[0]!.text;
    expect(text).toContain("Full content written to:");

    const spill = text.match(/Full content written to: (.+)/)![1]!.trim();
    expect(existsSync(spill)).toBe(true);
  });

  it("spills a { path } object beside the file, like the string form", () => {
    process.env.BARWISE_MCP_INLINE_LIMIT = "50";
    const dirOf = (r: { content: Array<{ text: string; }>; }) =>
      dirname(r.content[0]!.text.match(/Full content written to: (.+)/)![1]!.trim());

    const model = ws.fixture("simple.orm.yaml");
    const asString = dirOf(executeVerbalize(model));
    const asObject = dirOf(executeVerbalize({ path: model }));

    // The object form spills into the same cache dir next to the model file.
    // That is not the cwd's: the fixture sits in a subdirectory of it.
    expect(asObject).toBe(asString);
    expect(asObject).toBe(join(dirname(model), ".barwise", "mcp-cache"));
  });

  it("omits an empty counterexamples section for a fact type with no constraints", () => {
    const yaml = `
orm_version: "1.0"
model:
  name: Unconstrained Model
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
    const result = executeVerbalize(yaml, "A relates B", "full", true);
    expect(result.content[0]!.text).not.toContain("Counterexamples (");
  });

  it("elides readings past the summary preview and says how many more", () => {
    const facts = Array.from({ length: 25 }, (_, i) =>
      [
        `    - id: "ft-${i}"`,
        `      name: "A relates${i} B"`,
        "      roles:",
        `        - id: "r-a-${i}"`,
        "          player: ot-a",
        `          role_name: "relates${i}"`,
        `        - id: "r-b-${i}"`,
        "          player: ot-b",
        `          role_name: "is related${i} to"`,
        "      readings:",
        `        - "{0} relates${i} {1}"`,
        "      constraints:",
        "        - type: internal_uniqueness",
        `          roles: ["r-a-${i}"]`,
        "        - type: mandatory",
        `          role: "r-a-${i}"`,
      ].join("\n")).join("\n");
    const yaml = `orm_version: "1.0"\nmodel:\n  name: Big Verbalize Model\n`
      + "  object_types:\n"
      + "    - id: ot-a\n      name: A\n      kind: entity\n      reference_mode: a_id\n"
      + "    - id: ot-b\n      name: B\n      kind: entity\n      reference_mode: b_id\n"
      + `  fact_types:\n${facts}\n`;

    const result = executeVerbalize(yaml, undefined, "summary");
    const text = result.content[0]!.text;
    expect(text).toContain("more -- call again with mode='full'");
  });

  describe("project source", () => {
    const project = () => join(ws.fixture("project"), "project.orm-project.yaml");

    it("verbalizes every domain under a header when no domain is given", () => {
      const result = executeVerbalize(project());
      const text = result.content[0]!.text;
      expect(text).toContain("== crm ==");
      expect(text).toContain("== billing ==");
      expect(text).toContain("Customer");
      expect(text).toContain("Account");
    });

    it("verbalizes only the chosen domain", () => {
      const result = executeVerbalize(project(), undefined, "full", false, "crm");
      const text = result.content[0]!.text;
      expect(text).toContain("Customer");
      expect(text).not.toContain("Account");
      expect(text).not.toContain("== crm ==");
    });

    it("filters by a fact type that exists in only one domain", () => {
      // crm has "Customer has Email"; billing does not -- the multi-model
      // path formats a not-found message for the domain lacking it.
      const result = executeVerbalize(project(), "Customer has Email");
      const text = result.content[0]!.text;
      expect(text).toContain("has Email");
      expect(text).toContain('No fact type found matching "Customer has Email"');
    });

    it("summarizes each domain when mode is summary", () => {
      const result = executeVerbalize(project(), undefined, "summary");
      const text = result.content[0]!.text;
      expect(text).toContain("Verbalization summary");
    });

    it("carries assembly warnings alongside the resolved domain's output", () => {
      const broken = join(ws.fixture("project"), "broken.orm-project.yaml");
      const result = executeVerbalize(broken);
      const text = result.content[0]!.text;
      expect(text).toContain("Warning:");
      expect(text).toContain("ghost");
    });
  });
});
