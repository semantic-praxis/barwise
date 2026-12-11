/**
 * Tests for the merge_models tool.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "../../src/server.js";
import { executeMerge } from "../../src/tools/merge.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(__dirname, "../fixtures");

describe("merge_models tool", () => {
  // The merge tool writes the merged YAML back to the base file when the
  // base is a file path. Tests must use a temp copy as the base so repeated
  // runs don't mutate the committed fixture.
  let tempDir: string;
  let baseCopy: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "barwise-mcp-merge-test-"));
    baseCopy = join(tempDir, "simple.orm.yaml");
    copyFileSync(`${fixtures}/simple.orm.yaml`, baseCopy);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("returns unchanged for identical models", () => {
    const result = executeMerge(baseCopy, baseCopy);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.hasChanges).toBe(false);
    expect(parsed.valid).toBe(true);
  });

  it("merges additions from incoming model", () => {
    const result = executeMerge(
      baseCopy,
      `${fixtures}/simple-modified.orm.yaml`,
    );
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.hasChanges).toBe(true);
    expect(parsed.yaml).toBeDefined();
    // The modified fixture adds Email, so it should appear in merged output.
    expect(parsed.yaml).toContain("Email");
  });

  it("reports a fragment whose population names a fact type nothing defines", () => {
    // barwise-997, the MCP half. This tool WRITES the merged model back
    // to the base file, so a silent drop here does not just report
    // success -- it persists the loss. The population is carried into
    // the merged model now, the rule that already existed reports it,
    // and the tool's valid/errorCount say so.
    const result = executeMerge(
      baseCopy,
      `${fixtures}/fragment-typo-population.orm.yaml`,
    );
    const parsed = JSON.parse(result.content[0]!.text);

    expect(parsed.valid).toBe(false);
    expect(parsed.errorCount).toBeGreaterThan(0);
    expect(JSON.stringify(parsed.diagnostics)).toContain("population/dangling-fact-type");

    // And the base file is not overwritten with the broken result.
    expect(readFileSync(baseCopy, "utf8")).toBe(
      readFileSync(`${fixtures}/simple.orm.yaml`, "utf8"),
    );
  });

  it("includes structural diagnostics array", () => {
    const result = executeMerge(
      baseCopy,
      `${fixtures}/simple-modified.orm.yaml`,
    );
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed).toHaveProperty("diagnostics");
    expect(Array.isArray(parsed.diagnostics)).toBe(true);
    expect(parsed).toHaveProperty("errorCount");
  });

  it("returns content in MCP format", () => {
    const result = executeMerge(baseCopy, baseCopy);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]!.type).toBe("text");
  });
});

describe("merge_models registration", () => {
  it("tells the caller that a file-path base is written back", async () => {
    // The write-back is deliberate here (MCP and VS Code are editing tools)
    // and absent from the CLI's `barwise merge`. An agent learns it only
    // from this description, which used to tell it to write the result to a
    // file itself (barwise-xjf).
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "merge-test", version: "0.0.0" });
    await Promise.all([client.connect(clientTransport), createServer().connect(serverTransport)]);
    const tool = (await client.listTools()).tools.find((t) => t.name === "merge_models");
    await client.close();
    expect(tool?.description).toMatch(/written back to that file/);
  });
});

describe("merge_models never pairs by content (iri-identity 6a)", () => {
  const supplierShop = (p: string, party: string) =>
    `orm_version: "3.0"
model:
  name: Shop
  object_types:
    - { id: ${p}c, name: ${party}, kind: entity, reference_mode: nr }
    - { id: ${p}o, name: Order, kind: entity, reference_mode: nr }
  fact_types:
    - id: ${p}f
      name: Party places Order
      roles:
        - { id: ${p}r0, player: ${p}c, role_name: places }
        - { id: ${p}r1, player: ${p}o, role_name: placed by }
      readings: ["{0} places {1}"]
`;

  it("adds an element of the same shape as one in the base instead of folding it in", () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-mcp-merge-shape-"));
    try {
      const base = join(dir, "a.orm.yaml");
      writeFileSync(base, supplierShop("a", "Vendor"), "utf-8");
      const parsed = JSON.parse(executeMerge(base, supplierShop("b", "Supplier")).content[0]!.text);
      expect(parsed.valid).toBe(true);
      expect(parsed.yaml).toContain("name: Vendor");
      expect(parsed.yaml).toContain("name: Supplier");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("merge_models on two 3.x files with swapped positional ids (barwise-xv1)", () => {
  it("reports the refusal, and leaves the base file as it was", () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-mcp-merge-xv1-"));
    try {
      const base = join(dir, "pets.orm.yaml");
      copyFileSync(join(fixtures, "pets-3x.orm.yaml"), base);
      const before = readFileSync(base, "utf8");
      const result = executeMerge(base, join(fixtures, "pets-3x-swapped.orm.yaml"));
      const parsed = JSON.parse(result.content[0]!.text);
      expect(parsed.valid).toBe(false);
      expect(parsed.diagnostics.map((d: { ruleId: string; }) => d.ruleId)).toEqual(["merge-error"]);
      expect(parsed.diagnostics[0].message).toContain('share the id "ot0" ("Dog" and "Cat")');
      expect(readFileSync(base, "utf8")).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** A 2.0 model whose read drops one flag and keeps one of two others. */
const shop20 = `orm_version: "2.0"
model:
  name: Shop
  object_types:
    - { id: ot-c, name: Customer, kind: entity, reference_mode: nr }
    - { id: ot-nr, name: CustomerNr, kind: value }
    - { id: ot-n, name: Name, kind: value }
    - { id: ot-e, name: Email, kind: value }
  fact_types:
    - id: ft-nr
      name: Customer has CustomerNr
      roles:
        - { id: r-c, player: ot-c, role_name: has }
        - { id: r-nr, player: ot-nr, role_name: is of }
      readings: ["{0} has {1}"]
      constraints:
        - { id: u-nr, type: internal_uniqueness, roles: [r-nr], is_preferred: true }
    - id: ft-e
      name: Customer has Email
      roles:
        - { id: r-ce, player: ot-c, role_name: has }
        - { id: r-e, player: ot-e, role_name: is of }
      readings: ["{0} has {1}"]
      constraints:
        - { id: u-e, type: internal_uniqueness, roles: [r-e], is_preferred: true }
    - id: ft-n
      name: Customer has Name
      roles:
        - { id: r-cn, player: ot-c, role_name: has }
        - { id: r-n, player: ot-n, role_name: is of }
      readings: ["{0} has {1}"]
      constraints:
        - { id: u-cn, type: internal_uniqueness, roles: [r-cn], is_preferred: true }
`;

describe("merge_models on a base file before 4.0 (barwise-pwn)", () => {
  // The base is written back as 4.0. Reading a 2.0 file can change more
  // than its format: a flag that identifies no entity is dropped, and of
  // two flags naming one entity only one stays preferred. `barwise
  // migrate` reports both; a merge that writes the same file has to as
  // well, or the change lands on disk with nothing saying so.
  const incoming = `orm_version: "4.0"
model:
  name: Shop
  object_types:
    - { id: ot-p, name: Phone, kind: value }
`;

  it("writes the base as 4.0 and names what reading it changed", () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-mcp-merge-pwn-"));
    try {
      const base = join(dir, "shop.orm.yaml");
      writeFileSync(base, shop20);
      const parsed = JSON.parse(executeMerge(base, incoming).content[0]!.text);
      expect(parsed.writtenTo).toBe(base);
      expect(readFileSync(base, "utf-8")).toContain('orm_version: "4.0"');
      expect(parsed.migratedFrom).toBe("2.0");
      expect(parsed.migrationNotes).toHaveLength(2);
      expect(parsed.migrationNotes.join("\n")).toContain('"u-cn"');
      expect(parsed.migrationNotes.join("\n")).toContain('"Customer"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the changes when there is nothing to merge, though it writes nothing", () => {
    const parsed = JSON.parse(executeMerge(shop20, shop20).content[0]!.text);
    expect(parsed.hasChanges).toBe(false);
    expect(parsed.migratedFrom).toBe("2.0");
    expect(parsed.migrationNotes).toHaveLength(2);
  });

  it("says nothing of a migration when the base is already 4.0", () => {
    const more = incoming.replace("ot-p, name: Phone", "ot-f, name: Fax");
    const parsed = JSON.parse(executeMerge(incoming, more).content[0]!.text);
    expect(parsed.hasChanges).toBe(true);
    expect(parsed).not.toHaveProperty("migratedFrom");
    expect(parsed).not.toHaveProperty("migrationNotes");
  });
});

describe("merge_models with a 2.0 fragment that carries is_preferred flags (barwise-n9n.f06)", () => {
  const fragment20 = `orm_version: "2.0"
model:
  name: Shop
  object_types:
    - { id: ot-x, name: Extra, kind: value }
  fact_types:
    - id: ft-x
      name: Customer has Extra
      roles:
        - { id: r-cx, player: ot-c, role_name: has }
        - { id: r-x, player: ot-x, role_name: is of }
      readings: ["{0} has {1}"]
      constraints:
        - { id: u-x, type: internal_uniqueness, roles: [r-x], is_preferred: true }
`;
  const base40 = `orm_version: "4.0"
model:
  name: Shop
  object_types:
    - { id: ot-c, name: Customer, kind: value }
`;

  it("refuses, naming the elements the flags need, and leaves the base as it was", () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-mcp-merge-n9n-"));
    try {
      const base = join(dir, "shop.orm.yaml");
      writeFileSync(base, base40);
      expect(() => executeMerge(base, fragment20)).toThrow(/"ot-c".*is_preferred/);
      expect(readFileSync(base, "utf-8")).toBe(base40);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names what reading a complete 2.0 incoming model changed, apart from the base's", () => {
    const parsed = JSON.parse(executeMerge(base40, shop20).content[0]!.text);
    expect(parsed).not.toHaveProperty("migratedFrom");
    expect(parsed.incomingMigratedFrom).toBe("2.0");
    expect(parsed.incomingMigrationNotes).toHaveLength(2);
  });

  it("merges the same fragment once it carries no flag", () => {
    const merged = JSON.parse(
      executeMerge(base40, fragment20.replace(", is_preferred: true", "")).content[0]!.text,
    );
    expect(merged.hasChanges).toBe(true);
    expect(merged.yaml).toContain("Extra");
  });
});
