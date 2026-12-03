/**
 * Every uniqueness the DDL export writes as a UNIQUE clause comes back from
 * a dbt export and re-import (dbt-alternate-uniqueness.spec.md), and from
 * both DDL round trips (objectified-key-identifier.spec.md). Before,
 * the dbt export wrote a test only for each table's key, so all of them
 * were lost: every one of the tracked models listed below came back with none. It
 * lives in cli, the one package that depends on both formats and dbt, so
 * the three round trips are held to one description of the same models.
 *
 * Each UNIQUE is described without names, which can change on re-import (a
 * relationship's column is renamed for its player): per column, whether it
 * is a key column, a foreign key column and the table it references, or a
 * value column and its data type; and its table's key width. A uniqueness
 * read back on the wrong column, or the wrong side of a reference, changes
 * the description.
 */
import { type OrmModel, OrmYamlSerializer } from "@barwise/core";
import { RelationalMapper, routeUniqueOnly } from "@barwise/core/mapping";
import { DbtExportFormat, importDbtProject } from "@barwise/dbt";
import { DdlExportFormat, DdlImportFormat } from "@barwise/formats";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");

/** Every tracked model the router writes a UNIQUE for, found by scanning the corpus. */
const MODELS = [
  "docs/auction.orm.yaml",
  "examples/auction-project/domains/auctions.orm.yaml",
  "examples/auction-project/domains/catalog.orm.yaml",
  "examples/models/diagram-layout.orm.yaml",
  "examples/transcripts/clinic-appointments.orm.yaml",
  "test-plan/fixtures/external-uniqueness-violation.orm.yaml",
  "test-plan/fixtures/external-uniqueness.orm.yaml",
  "test-plan/fixtures/split-fixture.orm.yaml",
  "test-plan/fixtures/split-project/domains/programme.orm.yaml",
  "test-plan/fixtures/split-project/domains/venues.orm.yaml",
  "trial/customers/C01-hospital/kernel.orm.yaml",
  "trial/customers/C02-bank/kernel.orm.yaml",
  "trial/customers/C03-insurer/kernel.orm.yaml",
  "trial/customers/C04-marketplace/kernel.orm.yaml",
  "trial/customers/C05-manufacturer/kernel.orm.yaml",
  "trial/customers/C06-logistics/kernel.orm.yaml",
  "trial/customers/C07-telecom/kernel.orm.yaml",
  "trial/customers/C08-utility/kernel.orm.yaml",
  "trial/customers/C09-pharma/kernel.orm.yaml",
  "trial/customers/C10-university/kernel.orm.yaml",
  "trial/customers/C11-analytics/kernel.orm.yaml",
  "trial/customers/C12-benefits/kernel.orm.yaml",
  "trial/findings/barwise-nqd/base.orm.yaml",
  "trial/findings/barwise-nqd/incoming.orm.yaml",
  "trial/findings/barwise-rkm/after.orm.yaml",
  "trial/findings/barwise-rkm/before.orm.yaml",
];

/** Each UNIQUE the router writes for the model, described without names. */
function uniques(model: OrmModel): string[] {
  const schema = new RelationalMapper().map(model);
  return routeUniqueOnly(model, schema).uniques.map((u) => {
    const table = schema.tables.find((t) => t.name === u.tableName)!;
    const key = table.primaryKey.columnNames;
    const columns = u.columns.map((name) => {
      if (key.includes(name)) return "key";
      const fk = table.foreignKeys.find((f) => f.columnNames.includes(name));
      if (fk) return `fk:${fk.referencedTable}`;
      return `value:${table.columns.find((c) => c.name === name)!.dataType}`;
    }).sort();
    return `${key.length}-column key: ${columns.join(", ")}`;
  }).sort();
}

function dbtRoundTrip(model: OrmModel): OrmModel {
  const { files } = new DbtExportFormat().export(model, { annotate: false });
  const schemaYaml = files!.find((f) => f.name.endsWith("schema.yml"))!.content;
  return importDbtProject([schemaYaml]).model;
}

/**
 * The DDL round trips are held to the same descriptions. The annotated one
 * gained a UNIQUE in four of these models, on an objectified relationship
 * keyed on one column, until barwise-i3r (objectified-key-identifier.spec.md).
 */
const ROUND_TRIPS: Record<string, (m: OrmModel) => OrmModel> = {
  dbt: dbtRoundTrip,
  "DDL with annotations": (m) =>
    new DdlImportFormat().parse(new DdlExportFormat().export(m).text).model,
  "DDL without annotations": (m) =>
    new DdlImportFormat().parse(new DdlExportFormat().export(m, { annotate: false }).text).model,
};

const load = (file: string) =>
  new OrmYamlSerializer().deserialize(readFileSync(resolve(ROOT, file), "utf8"));

/** A description with the referenced table left off, so it names a shape and not a model. */
const shape = (description: string) => description.replace(/fk:[^,]+/g, "fk");

describe("a round trip keeps every uniqueness the DDL export writes", () => {
  for (const file of MODELS) {
    for (const [way, trip] of Object.entries(ROUND_TRIPS)) {
      it(`${file}, through ${way}`, () => {
        const model = load(file);
        const before = uniques(model);
        // Not vacuous: each listed model has one.
        expect(before.length).toBeGreaterThan(0);
        expect(uniques(trip(model))).toEqual(before);
      });
    }
  }
});

// Two shapes of UNIQUE were produced by one worked example alone, and the
// loop above asks only that each listed model has some UNIQUE, so both
// could have left the list with every case green. The split fixture is
// written to produce them (retired-example-removal.spec.md), and this
// asks it directly: asked of the list as a whole, another listed model
// could supply a shape the fixture had lost.
describe("the split fixture carries the UNIQUE shapes only it has", () => {
  const shapes = uniques(load("test-plan/fixtures/split-fixture.orm.yaml")).map(shape);

  it.each([
    // An entity with a one-to-one to a text value besides its identifier.
    "1-column key: value:TEXT",
    // A uniqueness over a table's key and a reference together.
    "1-column key: fk, key",
  ])("%s", (wanted) => {
    expect(shapes).toContain(wanted);
  });

  it("and one of its generated domains that imports another is listed, with a UNIQUE", () => {
    // The domains generated from the fixture are the tracked models with a
    // cross-domain reference. One of them has to be among the round trips
    // above, or no UNIQUE is carried through a model with an import. Asked
    // of the generated domains and not of the whole list, for the reason
    // the shapes are asked of the fixture.
    const importing = MODELS.filter((file) => {
      if (!file.startsWith("test-plan/fixtures/split-project/")) return false;
      const text = readFileSync(resolve(ROOT, file), "utf8");
      return /^ {2}imports:\n {4}\S/m.test(text) && uniques(load(file)).length > 0;
    });
    expect(importing).not.toEqual([]);
  });
});
