/**
 * barwise merge (docs/specs/cli-surface-parity.spec.md, workstream 1).
 *
 * Pure core, so this covers the whole command with no provider and no
 * key. The tests that matter most are the two about not writing: a
 * merge command's real risk is what it does to files, not what it
 * prints.
 */
import { CURRENT_ORM_VERSION } from "@barwise/core";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../workspace/run.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures");
const base = join(fixtures, "simple.orm.yaml");
const incoming = join(fixtures, "simple-modified.orm.yaml");

describe("barwise merge", () => {
  it("writes the merged model to stdout, carrying the added type", async () => {
    const result = await runCli(["merge", "--yes", base, incoming]);
    expect(result.exitCode).toBe(0);
    // simple-modified adds an Email value type; the merge must take it.
    expect(result.stdout).toContain("Email");
    expect(result.stdout).toContain("orm_version");
  });

  it("refuses a fragment whose population names a fact type nothing defines", async () => {
    // barwise-997: `barwise merge` exited 0 with the population gone and
    // nothing said. PR #487 widened the lenient load to populations so
    // the VALIDATOR could report such a reference; the merge then
    // deleted the evidence before the validator ran. The population is
    // carried into the merged model now, so the rule that already
    // existed for it fires and the command refuses to write.
    const fragment = join(fixtures, "fragment-typo-population.orm.yaml");
    const result = await runCli(["merge", "--yes", base, fragment]);

    expect(result.exitCode).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("population/dangling-fact-type");
    expect(`${result.stdout}${result.stderr}`).toContain("ft-typo");
  });

  it("loads both 1.0 inputs forward, merges them at the current version, and leaves both untouched [adr:schema-versioning#load-forward]", async () => {
    // The destructive default is the risk this command carries, so the
    // absence of writes is asserted directly rather than assumed. The
    // MCP tool writes back to its base file; this deliberately does not.
    // The success assertions come first: a merge that refused the files
    // would leave them untouched too.
    const before = [readFileSync(base, "utf8"), readFileSync(incoming, "utf8")];
    expect(before.every((text) => text.startsWith('orm_version: "1.0"'))).toBe(true);
    const result = await runCli(["merge", "--yes", base, incoming]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`orm_version: "${CURRENT_ORM_VERSION}"`);
    expect([readFileSync(base, "utf8"), readFileSync(incoming, "utf8")]).toEqual(before);
  });

  it("writes to --output when asked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-merge-"));
    const out = join(dir, "merged.orm.yaml");
    const result = await runCli(["merge", "--yes", base, incoming, "--output", out]);
    expect(result.exitCode).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("Email");
    // Output went to the file, not also to stdout.
    expect(result.stdout).toBe("");
  });

  it("reports no changes when a model is merged with itself, needing no --yes", async () => {
    const result = await runCli(["merge", base, base]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No changes");
  });

  it("refuses with exit 2 and writes nothing when no terminal can answer and --yes is absent", async () => {
    // Under vitest neither stdin nor stderr is a terminal: the CI case.
    const dir = mkdtempSync(join(tmpdir(), "barwise-merge-"));
    const out = join(dir, "merged.orm.yaml");
    const result = await runCli(["merge", base, incoming, "--output", out]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Pass --yes");
    expect(result.stdout).toBe("");
    expect(existsSync(out)).toBe(false);

    const json = await runCli(["merge", base, incoming, "--format", "json"]);
    expect(json.exitCode).toBe(2);
    expect(JSON.parse(json.stdout)).toMatchObject({
      valid: false,
      refused: expect.stringContaining("--yes"),
    });
  });

  it("skips a removal under --yes", async () => {
    // The other direction: simple-modified's Email is a removal from it.
    const dir = mkdtempSync(join(tmpdir(), "barwise-merge-"));
    const out = join(dir, "merged.orm.yaml");
    const result = await runCli(["merge", "--yes", incoming, base, "--output", out]);
    expect(result.exitCode).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("Email");
  });

  describe("when every change is skipped", () => {
    // The incoming model only drops Email, and --yes never applies a
    // removal, so nothing is accepted: the merge is the base as it was.
    let dir: string;
    let withEmail: string;
    let withoutEmail: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "barwise-merge-skip-"));
      withEmail = join(dir, "with-email.orm.yaml");
      withoutEmail = join(dir, "without-email.orm.yaml");
      const text = readFileSync(incoming, "utf8");
      writeFileSync(withEmail, text);
      const dropped = text.replace(
        '    - id: "ot-email"\n      name: "Email"\n      kind: "value"\n\n',
        "",
      );
      expect(dropped).not.toBe(text);
      writeFileSync(withoutEmail, dropped);
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it("still writes the base model, so stdout sent to a file is not left empty", async () => {
      const result = await runCli(["merge", "--yes", withEmail, withoutEmail]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("Email");
      expect(result.stderr).toContain("No change applied");
    });

    it("carries the base model in JSON", async () => {
      const result = await runCli(["merge", "--yes", withEmail, withoutEmail, "--format", "json"]);
      expect(result.exitCode).toBe(0);
      const parsed = JSON.parse(result.stdout);
      expect(parsed.applied).toBe(0);
      expect(parsed.yaml).toContain("Email");
    });

    it("leaves an --output that is the base itself byte for byte as it was", async () => {
      const before = readFileSync(withEmail, "utf8");
      const result = await runCli([
        "merge",
        "--yes",
        withEmail,
        withoutEmail,
        "--output",
        withEmail,
      ]);
      expect(result.exitCode).toBe(0);
      expect(readFileSync(withEmail, "utf8")).toBe(before);
    });
  });

  it("emits a machine-readable result under --format json", async () => {
    const result = await runCli(["merge", "--yes", base, incoming, "--format", "json"]);
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.hasChanges).toBe(true);
    expect(parsed.valid).toBe(true);
    expect(parsed.yaml).toContain("Email");
  });

  it("exits non-zero and writes nothing when the base file is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "barwise-merge-"));
    const out = join(dir, "merged.orm.yaml");
    const result = await runCli([
      "merge",
      "--yes",
      join(dir, "nope.orm.yaml"),
      incoming,
      "--output",
      out,
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("File not found");
    // A failed merge must not leave a partial file behind.
    expect(existsSync(out)).toBe(false);
  });

  it("accepts an incoming fragment that references types it does not redefine", async () => {
    // The lenient-load allowance: an incoming model may name a base
    // type as a role player without carrying its definition. Without
    // it, the deserializer rejects the fragment before the merge runs.
    const dir = mkdtempSync(join(tmpdir(), "barwise-merge-"));
    const copy = join(dir, "base.orm.yaml");
    copyFileSync(base, copy);
    const result = await runCli(["merge", "--yes", copy, incoming]);
    expect(result.exitCode).toBe(0);
  });
});

describe("barwise merge never pairs by content (iri-identity 6a)", () => {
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

  it("adds an element of the same shape as one in the base instead of folding it in", async () => {
    // Vendor and Supplier say the same thing, so `barwise diff` reports a
    // possible rename; merge diffs by id and name only and adds Supplier.
    const dir = mkdtempSync(join(tmpdir(), "barwise-merge-shape-"));
    const a = join(dir, "a.orm.yaml");
    const b = join(dir, "b.orm.yaml");
    writeFileSync(a, supplierShop("a", "Vendor"), "utf-8");
    writeFileSync(b, supplierShop("b", "Supplier"), "utf-8");
    const result = await runCli(["merge", "--yes", a, b, "--format", "json"]);
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.valid).toBe(true);
    expect(parsed.yaml).toContain("name: Vendor");
    expect(parsed.yaml).toContain("name: Supplier");
  });

  it("refuses two 3.x files whose positional ids name each other's elements (barwise-xv1)", async () => {
    // Both replay to 4.0 ids and pair by the ids their files stated, so
    // before the refusal ot0 turned Dog into Cat and exited 0.
    const result = await runCli([
      "merge",
      "--yes",
      join(fixtures, "pets-3x.orm.yaml"),
      join(fixtures, "pets-3x-swapped.orm.yaml"),
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain('share the id "ot0" ("Dog" and "Cat")');
    expect(result.stdout).toBe("");
  });
});

describe("barwise merge with a 2.0 fragment that carries is_preferred flags (barwise-n9n.f06)", () => {
  // A 2.0 flag names a uniqueness, and whom it identifies turns on the
  // players, which a fragment leaves to the base. Read leniently, the
  // fragment cannot place it, so the flag was dropped and the merge
  // exited 0. barwise migrate refuses the same file; so does merge now.
  const base20 = `orm_version: "2.0"
model:
  name: Shop
  object_types:
    - { id: ot-c, name: Customer, kind: entity, reference_mode: nr }
    - { id: ot-nr, name: CustomerNr, kind: value }
  fact_types:
    - id: ft-nr
      name: Customer has CustomerNr
      roles:
        - { id: r-c, player: ot-c, role_name: has }
        - { id: r-nr, player: ot-nr, role_name: is of }
      readings: ["{0} has {1}"]
      constraints:
        - { id: u-nr, type: internal_uniqueness, roles: [r-nr], is_preferred: true }
`;
  const fragment20 = `orm_version: "2.0"
model:
  name: Shop
  object_types:
    - { id: ot-e, name: Email, kind: value }
  fact_types:
    - id: ft-e
      name: Customer has Email
      roles:
        - { id: r-ce, player: ot-c, role_name: has }
        - { id: r-e, player: ot-e, role_name: is of }
      readings: ["{0} has {1}"]
      constraints:
        - { id: u-e, type: internal_uniqueness, roles: [r-e], is_preferred: true }
`;

  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "barwise-merge-n9n-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const files = (fragment: string) => {
    const basePath = join(dir, "base.orm.yaml");
    const fragmentPath = join(dir, "fragment.orm.yaml");
    writeFileSync(basePath, base20);
    writeFileSync(fragmentPath, fragment);
    return { basePath, fragmentPath };
  };

  it("refuses, naming the elements the flags need, and writes nothing", async () => {
    const { basePath, fragmentPath } = files(fragment20);
    const out = join(dir, "out.orm.yaml");
    const result = await runCli(["merge", "--yes", basePath, fragmentPath, "--output", out]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(fragmentPath);
    expect(result.stderr).toContain('"ot-c"');
    expect(result.stderr).toContain("is_preferred");
    expect(existsSync(out)).toBe(false);
  });

  it("refuses in JSON too, with the reason on stdout", async () => {
    const { basePath, fragmentPath } = files(fragment20);
    const result = await runCli(["merge", "--yes", basePath, fragmentPath, "--format", "json"]);
    expect(result.exitCode).toBe(1);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.valid).toBe(false);
    expect(parsed.refused).toContain('"ot-c"');
  });

  it("merges the same fragment once it carries no flag", async () => {
    const { basePath, fragmentPath } = files(fragment20.replace(", is_preferred: true", ""));
    const result = await runCli(["merge", "--yes", basePath, fragmentPath]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Email");
  });

  it("names on stderr what reading an older base changed (barwise-pwn)", async () => {
    // A flag on a uniqueness over the entity's own role identifies no
    // entity, so reading the 2.0 base drops it.
    const { basePath, fragmentPath } = files(fragment20.replace(", is_preferred: true", ""));
    writeFileSync(
      basePath,
      base20.replace("roles: [r-nr], is_preferred: true", "roles: [r-c], is_preferred: true"),
    );
    const result = await runCli(["merge", "--yes", basePath, fragmentPath]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain(
      `Note: reading ${basePath} (2.0) dropped the is_preferred flag on constraint "u-nr"`,
    );
  });
});
