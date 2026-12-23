/**
 * Tests for splitModel: cutting a monolithic .orm.yaml into a
 * multi-domain project with suggested context mappings.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseSplitConfig } from "../../src/project/splitConfig.js";
import {
  ModelSplitError,
  splitFiles,
  splitModel,
  type SplitResult,
} from "../../src/project/splitModel.js";
import { OrmYamlSerializer } from "../../src/serialization/OrmYamlSerializer.js";
import { assembleProject, type ProjectFiles } from "../../src/serialization/projectAssembly.js";
import { ProjectSerializer } from "../../src/serialization/ProjectSerializer.js";
import { CURRENT_ORM_VERSION } from "../../src/serialization/schemaVersion.js";
import { projectRules } from "../../src/validation/rules/projectRules.js";
import { ValidationEngine } from "../../src/validation/ValidationEngine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../../..");

/**
 * Each committed project that splitModel generated, with what it was
 * generated from. Paths from the workspace root.
 */
const GENERATED_PROJECTS = [
  {
    model: "test-plan/fixtures/split-fixture.orm.yaml",
    config: "test-plan/fixtures/split-fixture.split.yaml",
    project: "test-plan/fixtures/split-project",
  },
] as const;

/** As much of a domain file as these tests read. */
interface RawDomain {
  model: {
    imports?: Record<string, string>;
    object_types?: { id: string; preferred_identifier?: string; }[];
    fact_types?: { id: string; }[];
    constraints?: unknown[];
  };
}

/** A two-domain shop model with one cross-domain fact type. */
const SHOP_MODEL = `orm_version: "1.0"
model:
  name: shop
  object_types:
    - { id: ot-customer, name: Customer, kind: entity, reference_mode: customer_id }
    - { id: ot-email, name: Email, kind: value }
    - { id: ot-invoice, name: Invoice, kind: entity, reference_mode: invoice_id }
    - { id: ot-amount, name: Amount, kind: value }
  fact_types:
    - id: ft-cust-email
      name: Customer has Email
      roles:
        - { id: r1, player: ot-customer, role_name: has }
        - { id: r2, player: ot-email, role_name: of }
      readings: ["{0} has {1}"]
      constraints:
        - { type: internal_uniqueness, roles: [r1] }
    - id: ft-inv-amount
      name: Invoice has Amount
      roles:
        - { id: r3, player: ot-invoice, role_name: has }
        - { id: r4, player: ot-amount, role_name: of }
      readings: ["{0} has {1}"]
    - id: ft-cust-invoice
      name: Customer pays Invoice
      roles:
        - { id: r5, player: ot-customer, role_name: pays }
        - { id: r6, player: ot-invoice, role_name: paid-by }
      readings: ["{0} pays {1}"]
`;

describe("splitModel", () => {
  /** Assemble a SplitResult into a project via the pure assembler. */
  function load(result: ReturnType<typeof splitModel>) {
    const files: ProjectFiles = {
      domains: new Map(result.domains.map((d) => [d.fileName, { content: d.yaml }])),
      mappings: new Map(result.mappings.map((m) => [m.fileName, { content: m.yaml }])),
    };
    return assembleProject(result.manifestYaml, files);
  }

  it("rejects an empty or whitespace-only project name", () => {
    expect(() =>
      splitModel(SHOP_MODEL, {
        projectName: "   ",
        domains: { crm: ["Customer"], billing: ["Invoice"] },
      })
    ).toThrow(ModelSplitError);
  });

  it("rejects a config with fewer than two domains", () => {
    expect(() => splitModel(SHOP_MODEL, { projectName: "P", domains: { only: [] } })).toThrow(
      ModelSplitError,
    );
  });

  it("rejects input that is not a valid ORM model", () => {
    expect(() =>
      splitModel("not: a model", {
        projectName: "P",
        domains: { a: [], b: [] },
      })
    ).toThrow(ModelSplitError);
  });

  it("rejects a domain name that would place its file outside domains/", () => {
    // The name becomes `domains/<name>.orm.yaml`; a caller writing the
    // result under a chosen directory cannot see that `../x` escapes it.
    for (const bad of ["../escape", "a/b", "a\\b", "  "]) {
      expect(() =>
        splitModel(SHOP_MODEL, {
          projectName: "Shop",
          domains: { [bad]: ["Customer"], billing: ["Invoice"] },
        })
      ).toThrow(/cannot be used as a file name/);
    }
  });

  it("accepts dot names, which the .orm.yaml suffix keeps inside domains/", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { "..": ["Customer"], billing: ["Invoice"] },
    });
    expect(result.domains[0]?.fileName).toBe("domains/...orm.yaml");
  });

  it("names the manifest in the result, so no writer restates it", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    expect(result.manifestFileName).toBe("project.orm-project.yaml");
  });

  it("lists every file a writer must check and write, manifest last", () => {
    // The CLI and the MCP tool both write exactly this list; the manifest
    // goes last so a write that fails partway never leaves a manifest
    // naming files that are not there.
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    expect(splitFiles(result).map((f) => f.path)).toEqual([
      "domains/crm.orm.yaml",
      "domains/billing.orm.yaml",
      ...result.mappings.map((m) => m.fileName),
      "project.orm-project.yaml",
    ]);
    expect(result.mappings.length).toBeGreaterThan(0);
    expect(splitFiles(result).at(-1)?.content).toBe(result.manifestYaml);
  });

  it("makes a /-ending source namespace the project's iri_base (iri-identity WS4)", () => {
    const serializer = new OrmYamlSerializer();
    const model = serializer.deserialize(SHOP_MODEL);
    model.namespace = "https://data.acme.com/shop/";
    const result = splitModel(serializer.serialize(model), {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    expect(new ProjectSerializer().deserialize(result.manifestYaml).iriBase).toBe(
      "https://data.acme.com/shop/",
    );
    for (const d of result.domains) expect(parse(d.yaml).model.namespace).toBeUndefined();
    expect(result.warnings.some((w) => w.includes("namespace"))).toBe(false);
  });

  it("drops a #-ending source namespace with a warning, since it cannot be a base", () => {
    const serializer = new OrmYamlSerializer();
    const model = serializer.deserialize(SHOP_MODEL);
    model.namespace = "https://data.acme.com/shop#";
    const result = splitModel(serializer.serialize(model), {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    expect(parse(result.manifestYaml).project.iri_base).toBeUndefined();
    expect(result.warnings).toContainEqual(
      expect.stringContaining('namespace "https://data.acme.com/shop#" ends in "#"'),
    );
  });

  it("states CURRENT_ORM_VERSION in every domain file, whatever the source stated [adr:schema-versioning#version-signal]", () => {
    // splitModel writes domain files itself rather than through the
    // serializer, so the serializer's own stamp test does not reach them.
    // SHOP_MODEL is 1.0: a domain file that copied the source's version
    // would claim 1.0 for a 4.0 document.
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    expect(result.domains).toHaveLength(2);
    for (const domain of result.domains) {
      expect((parse(domain.yaml) as { orm_version: unknown; }).orm_version).toBe(
        CURRENT_ORM_VERSION,
      );
    }
  });

  it("produces one domain file per configured context", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    expect(result.domains.map((d) => d.context)).toEqual(["crm", "billing"]);
    expect(result.domains[0]?.fileName).toBe("domains/crm.orm.yaml");
  });

  it("infers a home for value types from the fact types that use them", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    const crm = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "crm")!.yaml,
    );
    const billing = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "billing")!.yaml,
    );
    // Email is reachable only from Customer; Amount only from Invoice.
    expect(crm.getObjectTypeByName("Email")).toBeDefined();
    expect(billing.getObjectTypeByName("Amount")).toBeDefined();
  });

  it("shadows a cross-domain object type and suggests a mapping", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    // "Customer pays Invoice" is homed in crm (tie broken to first role);
    // Invoice is therefore shadowed into crm.
    const crmYaml = result.domains.find((d) => d.context === "crm")!.yaml;
    const crm = new OrmYamlSerializer().deserialize(crmYaml);
    const invoice = crm.getObjectTypeByName("Invoice");
    // The shadow's id names its owner, through an import; nothing else
    // states ownership (iri-identity 6d).
    expect(invoice?.id).toBe("billing:Invoice");
    expect([...crm.imports]).toEqual([["billing", "billing"]]);
    expect(crmYaml).not.toContain("source_context");
    // Every reference to it names the shadow.
    expect(crm.getFactTypeByName("Customer pays Invoice")!.roles.map((r) => r.playerId))
      .toContain("billing:Invoice");

    expect(result.mappings).toHaveLength(1);
    expect(result.mappings[0]?.fileName).toBe("mappings/billing-crm.map.yaml");
    expect(result.mappings[0]?.yaml).toContain("Invoice");
  });

  it("produces a project that loads and validates with no errors", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice"] },
    });
    const { project, problems } = load(result);
    expect(problems).toEqual([]);

    const engine = new ValidationEngine();
    for (const domain of project.domains) {
      const errors = engine
        .validate(domain.model!)
        .filter((d) => d.severity === "error");
      expect(errors).toEqual([]);
    }
    expect(
      projectRules(project).filter((d) => d.severity === "error"),
    ).toEqual([]);
  });

  it("splits the split fixture into a valid four-domain project", () => {
    const result = splitFixture();
    expect(result.domains).toHaveLength(4);

    const { project, problems } = load(result);
    expect(problems).toEqual([]);

    const engine = new ValidationEngine();
    for (const domain of project.domains) {
      const errors = engine
        .validate(domain.model!)
        .filter((d) => d.severity === "error");
      expect(errors, `domain ${domain.context}`).toEqual([]);
    }
    expect(
      projectRules(project).filter((d) => d.severity === "error"),
    ).toEqual([]);
  });

  // The fixture is the one tracked model that reaches three branches of
  // splitModel, and "four valid domains" is true with any of them broken:
  // three mutations passed the test above unnoticed. The first three
  // expectations here are each what one branch produces, and the fourth
  // pins the subset that crosses two domains. It is a test of its own, selected by name
  // when the branches are mutated, because the drift test below also fails
  // on any of the three and would hide an expectation here that asserted
  // nothing (retired-example-removal.spec.md).
  it("split fixture outcomes: the objectifying type, the identifier, the outvoted first role, the subset", () => {
    const result = splitFixture();
    const domain = (context: string) =>
      (parse(result.domains.find((d) => d.context === context)!.yaml) as RawDomain).model;
    const factTypeIds = (context: string) => (domain(context).fact_types ?? []).map((ft) => ft.id);
    const objectType = (context: string, id: string) =>
      (domain(context).object_types ?? []).find((ot) => ot.id === id);

    // Booking objectifies a fact type homed in "people". The config does not
    // list it, so it goes with its fact type and nobody is told the config
    // was overruled; and it is not among the types a neighbour vote placed.
    expect(objectType("people", "Booking")).toBeDefined();
    expect(result.warnings.filter((w) => w.includes("objectifies"))).toEqual([]);
    const inferred = result.warnings.find((w) => w.startsWith("Inferred a domain"));
    expect(inferred).toContain("SeatLabel -> people");
    expect(inferred).not.toContain("Booking");

    // An identifier whose constraint is in the entity's own domain is kept.
    expect(objectType("people", "Attendee")?.preferred_identifier).toBe("uc_attendee_nr");
    expect(objectType("people", "Booking")?.preferred_identifier).toBe("uc_booking");
    expect(result.warnings.filter((w) => w.includes("preferred identifier"))).toEqual([]);

    // The ternary's first role is played from "people"; its other two from
    // "programme", which outvotes it.
    expect(factTypeIds("programme")).toContain("Speaker_presents_Session_in_Track");
    expect(factTypeIds("people")).not.toContain("Speaker_presents_Session_in_Track");

    // The subset's two sides are in different domains, so neither keeps it,
    // and each side says so.
    expect(result.warnings.filter((w) => w.startsWith("Dropped a"))).toEqual([
      'Dropped a "subset" constraint from domain "people": it references '
      + "roles or subtype facts owned by another domain.",
      'Dropped a "subset" constraint from domain "billing": it references '
      + "roles or subtype facts owned by another domain.",
    ]);
    for (const context of ["people", "billing"]) {
      expect(domain(context).constraints ?? []).toEqual([]);
    }
  });

  // test-plan/fixtures/split-project/ is a copy of what this function
  // writes, committed because the model corpus sweeps need a tracked model
  // with a cross-domain reference and no other has one. A copy that must
  // agree carries a check: delete it and regenerate it with `barwise project split` when
  // this fails for a reason you meant. A second generated project is one
  // more entry in GENERATED_PROJECTS.
  for (const generated of GENERATED_PROJECTS) {
    it(`${generated.project} is what splitModel writes for its source`, () => {
      const written = splitFiles(
        splitModel(
          readFileSync(join(repoRoot, generated.model), "utf-8"),
          parseSplitConfig(readFileSync(join(repoRoot, generated.config), "utf-8")),
        ),
      );
      const root = join(repoRoot, generated.project);
      const committed = (readdirSync(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
        .sort();
      expect(committed).toEqual(written.map((f) => f.path).sort());
      for (const file of written) {
        expect(readFileSync(join(root, file.path), "utf-8"), file.path).toBe(file.content);
      }
    });
  }

  it("the committed split project holds an import and a qualified id", () => {
    // What the corpus sweeps read it for. Without this, a fixture edit that
    // put every type in one domain would leave the drift test green and no
    // tracked model with a cross-domain reference.
    const domains = ["people", "programme", "venues", "billing"].map((context) =>
      (parse(
        readFileSync(
          join(repoRoot, "test-plan/fixtures/split-project/domains", `${context}.orm.yaml`),
          "utf-8",
        ),
      ) as RawDomain).model
    );
    const importing = domains.filter((m) => Object.keys(m.imports ?? {}).length > 0);
    expect(importing.length).toBeGreaterThan(0);
    expect(
      importing.some((m) => (m.object_types ?? []).some((ot) => ot.id.includes(":"))),
    ).toBe(true);
  });

  it("refuses a source without orm_version rather than inventing one (barwise-5t9.14)", () => {
    // The schema requires the version at the root, and the source is
    // validated before it is split, so the fallback that used to write
    // a literal "1.0" here could never run. Pin the refusal so nobody
    // reintroduces a default for a path the schema has closed.
    expect(() =>
      splitModel("model:\n  name: unversioned\n", {
        projectName: "Unversioned",
        domains: { a: [], b: [] },
      })
    ).toThrow(/orm_version/);
  });

  it("produces empty domains for a model with no object types or fact types", () => {
    const result = splitModel('orm_version: "1.0"\nmodel:\n  name: empty\n', {
      projectName: "Empty",
      domains: { a: [], b: [] },
    });

    expect(result.domains).toHaveLength(2);
    for (const domain of result.domains) {
      expect(domain.yaml).not.toContain("object_types:");
      expect(domain.yaml).not.toContain("fact_types:");
    }
    expect(result.warnings.some((w) => w.includes('Domain "a" has no object types'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('Domain "b" has no object types'))).toBe(true);
  });

  it("gives an unhomed, unreferenced object type a fallback home with a warning", () => {
    const model = `orm_version: "1.0"
model:
  name: orphan-test
  object_types:
    - { id: ot-customer, name: Customer, kind: entity, reference_mode: customer_id }
    - { id: ot-orphan, name: Orphan, kind: value }
`;
    // Orphan participates in no fact type and is not listed in the
    // config, so it can be neither assigned nor inferred.
    const result = splitModel(model, {
      projectName: "P",
      domains: { a: ["Customer"], b: [] },
    });

    expect(
      result.warnings.some((w) => w.includes('Could not infer a domain for object type "Orphan"')),
    ).toBe(true);
    const domainA = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "a")!.yaml,
    );
    expect(domainA.getObjectTypeByName("Orphan")).toBeDefined();
  });

  it("warns about a config name that matches no object type in the source model", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer", "Ghost"], billing: ["Invoice"] },
    });

    expect(
      result.warnings.some((w) =>
        w.includes('Config assigns object type "Ghost" to domain "crm"')
        && w.includes("no such object type")
      ),
    ).toBe(true);
  });

  it("keeps the first domain when an object type is assigned to two domains", () => {
    const result = splitModel(SHOP_MODEL, {
      projectName: "Shop",
      domains: { crm: ["Customer"], billing: ["Invoice", "Customer"] },
    });

    expect(
      result.warnings.some((w) =>
        w.includes('Object type "Customer" is assigned to multiple domains')
        && w.includes('keeping "crm"')
      ),
    ).toBe(true);
    const crm = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "crm")!.yaml,
    );
    expect(crm.getObjectTypeByName("Customer")).toBeDefined();
  });

  it("treats a domain with no per-domain list as owning nothing", () => {
    const config = { projectName: "Shop", domains: { crm: ["Customer"] } } as unknown as {
      projectName: string;
      domains: Record<string, string[]>;
    };
    // A context present in the config but with its list omitted entirely
    // (as opposed to an explicit empty array) -- possible from a JS
    // caller even though SplitConfig's type says otherwise.
    (config.domains as Record<string, string[] | undefined>).billing = undefined;

    const result = splitModel(SHOP_MODEL, config);
    expect(result.domains.map((d) => d.context)).toEqual(["crm", "billing"]);
  });

  it("falls back to the first domain for a fact type whose players are all still unhomed", () => {
    // Two value types connected only to each other and to nothing else:
    // neither is in the config, and inference has no homed neighbour to
    // seed from, so their fact type's home falls back to the first
    // configured domain.
    const model = `orm_version: "1.0"
model:
  name: isolated-test
  object_types:
    - { id: ot-customer, name: Customer, kind: entity, reference_mode: customer_id }
    - { id: ot-x, name: X, kind: value }
    - { id: ot-y, name: Y, kind: value }
  fact_types:
    - id: ft-x-relates-y
      name: X relates Y
      roles:
        - { id: rx, player: ot-x, role_name: relates }
        - { id: ry, player: ot-y, role_name: is related to }
      readings: ["{0} relates {1}"]
`;
    const result = splitModel(model, {
      projectName: "P",
      domains: { first: ["Customer"], second: [] },
    });

    const first = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "first")!.yaml,
    );
    expect(first.getFactTypeByName("X relates Y")).toBeDefined();
  });

  it("drops a join constraint whose operands reach roles in two domains", () => {
    // "Person was born in Country" (homed in "identity", Person is its
    // first role) carries a join_equality constraint whose second operand
    // walks the roles of "Country grants citizenship to Person" -- a fact
    // type homed in "geo" (Country is ITS first role). The constraint's
    // own roles are local to "identity", but one operand reaches into
    // "geo", so it must be dropped from both domains with the existing
    // cross-domain warning, not kept because its own fact type is local.
    const model = `orm_version: "1.0"
model:
  name: citizenship-test
  object_types:
    - { id: ot-person, name: Person, kind: entity, reference_mode: person_id }
    - { id: ot-country, name: Country, kind: entity, reference_mode: country_name }
  fact_types:
    - id: ft-born
      name: Person was born in Country
      roles:
        - { id: r-born-person, player: ot-person, role_name: born }
        - { id: r-born-country, player: ot-country, role_name: birthplace-of }
      readings: ["{0} was born in {1}"]
      constraints:
        - type: join_equality
          operands:
            - path: { root: ot-person, steps: [{ entry: r-born-person, exit: r-born-country }] }
              projection: [0, 1]
            - path: { root: ot-country, steps: [{ entry: r-citizen-country, exit: r-citizen-person }] }
              projection: [1, 0]
    - id: ft-citizen
      name: Country grants citizenship to Person
      roles:
        - { id: r-citizen-country, player: ot-country, role_name: grants-citizenship-to }
        - { id: r-citizen-person, player: ot-person, role_name: citizen-of }
      readings: ["{0} grants citizenship to {1}"]
`;
    const result = splitModel(model, {
      projectName: "P",
      domains: { identity: ["Person"], geo: ["Country"] },
    });

    const identity = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "identity")!.yaml,
    );
    const born = identity.getFactTypeByName("Person was born in Country")!;
    expect(identity.constraintsTouching(born.id)).toHaveLength(0);
    expect(
      result.warnings.some((w) =>
        // A constraint across fact types is the model's, with no host fact
        // type to name (orm-format-3 WS4b): the warning names the domain.
        w.includes('Dropped a "join_equality" constraint from domain "identity"')
      ),
    ).toBe(true);
  });

  it("resolves objectified fact type home conflicts, carries populations, and warns about diagrams", () => {
    const model = `orm_version: "1.0"
model:
  name: obj-test
  object_types:
    - { id: ot-person, name: Person, kind: entity, reference_mode: person_id }
    - { id: ot-marriage-ok, name: MarriageOk, kind: entity, reference_mode: marriage_ok_id }
    - { id: ot-marriage-conflict, name: MarriageConflict, kind: entity, reference_mode: marriage_conflict_id }
  fact_types:
    - id: ft-marries-ok
      name: Person marries Person Ok
      roles:
        - { id: rok1, player: ot-person, role_name: marries }
        - { id: rok2, player: ot-person, role_name: is married to }
      readings: ["{0} marries {1}"]
    - id: ft-marries-conflict
      name: Person marries Person Conflict
      roles:
        - { id: rc1, player: ot-person, role_name: marries }
        - { id: rc2, player: ot-person, role_name: is married to }
      readings: ["{0} marries {1}"]
  objectified_fact_types:
    - { id: obj-ok, fact_type: ft-marries-ok, object_type: ot-marriage-ok }
    - { id: obj-conflict, fact_type: ft-marries-conflict, object_type: ot-marriage-conflict }
  populations:
    - id: pop-1
      fact_type: ft-marries-ok
      instances:
        - { id: inst-1, role_values: { rok1: P1, rok2: P2 } }
  definitions:
    - { term: Person, definition: "A human being." }
  diagrams:
    - { name: main }
`;
    // MarriageOk is pre-assigned to the same domain its fact type lands
    // in (a no-op); MarriageConflict is pre-assigned to the other domain,
    // forcing a conflict warning and a move to follow its fact type.
    const result = splitModel(model, {
      projectName: "P",
      domains: { a: ["Person", "MarriageOk"], b: ["MarriageConflict"] },
    });

    expect(
      result.warnings.some((w) =>
        w.includes('Object type "MarriageConflict" objectifies a fact type homed in "a"')
        && w.includes('assigned it to "b"')
      ),
    ).toBe(true);

    const domainA = new OrmYamlSerializer().deserialize(
      result.domains.find((d) => d.context === "a")!.yaml,
    );
    // Both objectified entity types end up in "a", following their fact types.
    expect(domainA.getObjectTypeByName("MarriageOk")).toBeDefined();
    expect(domainA.getObjectTypeByName("MarriageConflict")).toBeDefined();
    expect(domainA.populations).toHaveLength(1);
    expect(domainA.definitions.some((d) => d.term === "Person")).toBe(true);

    // Domain "b" is left with nothing of its own.
    expect(
      result.warnings.some((w) => w.includes('Domain "b" has no object types or fact types')),
    ).toBe(true);

    expect(
      result.warnings.some((w) => w.includes("diagram layout(s)") && w.includes("not carried")),
    ).toBe(true);
  });
});

/** The split fixture, split by its own config. */
function splitFixture(): SplitResult {
  const [generated] = GENERATED_PROJECTS;
  return splitModel(
    readFileSync(join(repoRoot, generated!.model), "utf-8"),
    parseSplitConfig(readFileSync(join(repoRoot, generated!.config), "utf-8")),
  );
}
