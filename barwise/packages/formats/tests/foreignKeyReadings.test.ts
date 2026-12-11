/**
 * An unannotated foreign key imports with the row's role first, a reading
 * each way, and a grammatical verb (barwise-ozl). Before, the referenced
 * entity's role came first under a name that said the opposite, so
 * `sales_order.customer_id` was named "SalesOrder references Customer"
 * and verbalized as "Customer references SalesOrder"; a column not named
 * after its target became the verb ("SalesOrder customerNumber
 * Customer"); the inverse role was "is references by"; and the one
 * reading drew a warning from validate on the importer's own output.
 *
 * Each case checks that the name, the verbalization, `query` and
 * `validate` agree, since the defect was three of them disagreeing.
 */
import { type FactType, type OrmModel, ValidationEngine } from "@barwise/core";
import { formatQueryResult, parseQuery, queryModel } from "@barwise/core/query";
import { Verbalizer } from "@barwise/core/verbalization";
import { describe, expect, it } from "vitest";
import { DdlImportFormat } from "../src/ddl/DdlImportFormat.js";

const importer = new DdlImportFormat();

const CUSTOMER = `CREATE TABLE customer (
  customer_id INTEGER NOT NULL, name VARCHAR(50) NOT NULL, PRIMARY KEY (customer_id));`;

function importDdl(ddl: string): OrmModel {
  return importer.parse(`${CUSTOMER}\n${ddl}`).model;
}

/** The one fact type over these two players. */
function between(model: OrmModel, row: string, target: string): FactType {
  const id = (name: string) => model.objectTypes.find((o) => o.name === name)!.id;
  const found = model.factTypes.filter((f) =>
    f.roles.length === 2 && f.roles[0]!.playerId === id(row) && f.roles[1]!.playerId === id(target)
  );
  expect(found, model.factTypes.map((f) => f.name).join(", ")).toHaveLength(1);
  return found[0]!;
}

/** The fact type's sentences as verbalize prints them, its readings only. */
function sentences(model: OrmModel, ft: FactType): string[] {
  return new Verbalizer().verbalizeModel(model)
    .filter((v) => v.sourceElementId === ft.id && v.category === "fact_type")
    .map((v) => v.text);
}

function query(model: OrmModel, text: string): string {
  return formatQueryResult(queryModel(model, parseQuery(text)));
}

/** Diagnostics on the fact type, of any severity. */
function diagnosticsOn(model: OrmModel, ft: FactType): string[] {
  return new ValidationEngine().validate(model)
    .filter((d) => d.elementId === ft.id || ft.roles.some((r) => r.id === d.elementId))
    .map((d) => d.message);
}

describe("an unannotated foreign key's readings", () => {
  it("of a column named after its target say the row references it, each way", () => {
    const model = importDdl(`CREATE TABLE sales_order (
      order_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, PRIMARY KEY (order_id),
      FOREIGN KEY (customer_id) REFERENCES customer (customer_id));`);
    const ft = between(model, "SalesOrder", "Customer");
    expect(ft.name).toBe("SalesOrder references Customer");
    expect(ft.readings.map((r) => r.template)).toEqual([
      "{0} references {1}",
      "{1} is referenced by {0}",
    ]);
    expect(ft.roles.map((r) => r.name)).toEqual(["references", "is referenced by"]);
    expect(sentences(model, ft)).toEqual([
      "SalesOrder references Customer",
      "Customer is referenced by SalesOrder",
    ]);
    expect(query(model, "fact-types-of Customer")).toContain("SalesOrder references Customer");
    expect(query(model, "fact-types-of Customer")).not.toContain("Customer references SalesOrder");
    expect(query(model, "path SalesOrder Customer")).toContain("references");
    expect(diagnosticsOn(model, ft)).toEqual([]);
  });

  it("of a column named for the referenced key, not the table, read the same way", () => {
    const model = importer.parse(`
      CREATE TABLE customer (customer_number INTEGER NOT NULL, PRIMARY KEY (customer_number));
      CREATE TABLE invoice (invoice_id INTEGER NOT NULL, customer_number INTEGER,
        PRIMARY KEY (invoice_id), FOREIGN KEY (customer_number) REFERENCES customer (customer_number));`)
      .model;
    const ft = between(model, "Invoice", "Customer");
    expect(ft.name).toBe("Invoice references Customer");
    expect(sentences(model, ft)).toEqual([
      "Invoice references Customer",
      "Customer is referenced by Invoice",
    ]);
    expect(diagnosticsOn(model, ft)).toEqual([]);
  });

  it("of a plural target table still count as named after it", () => {
    const model = importer.parse(`
      CREATE TABLE categories (id INTEGER NOT NULL, PRIMARY KEY (id));
      CREATE TABLE post (id INTEGER NOT NULL, category_id INTEGER NOT NULL, PRIMARY KEY (id),
        FOREIGN KEY (category_id) REFERENCES categories (id));`).model;
    expect(model.factTypes.map((f) => f.name)).toContain("Post references Categories");
  });

  it("of a plural target name the role without the target's own word, singular or not", () => {
    const model = importer.parse(`
      CREATE TABLE addresses (id INTEGER NOT NULL, PRIMARY KEY (id));
      CREATE TABLE shipment (id INTEGER NOT NULL, shipping_address_id INTEGER, PRIMARY KEY (id),
        FOREIGN KEY (shipping_address_id) REFERENCES addresses (id));`).model;
    const ft = between(model, "Shipment", "Addresses");
    expect(ft.name).toBe("Shipment references Addresses as shipping address");
    expect(ft.roles.map((r) => r.name)).toEqual(["references", "shipping"]);
  });

  it("of a column with words of its own name the role the target plays", () => {
    const model = importDdl(`CREATE TABLE invoice (
      invoice_id INTEGER NOT NULL, billing_customer_id INTEGER, PRIMARY KEY (invoice_id),
      FOREIGN KEY (billing_customer_id) REFERENCES customer (customer_id));`);
    const ft = between(model, "Invoice", "Customer");
    expect(ft.name).toBe("Invoice references Customer as billing customer");
    expect(ft.roles.map((r) => r.name)).toEqual(["references", "billing"]);
    expect(sentences(model, ft)).toEqual([
      "Invoice references Customer as billing customer",
      "Customer is billing customer of Invoice",
    ]);
    expect(query(model, "fact-types-of Invoice")).toContain(
      "Invoice references Customer as billing customer",
    );
    expect(diagnosticsOn(model, ft)).toEqual([]);
  });

  it("of a column ending in a preposition make it the verb", () => {
    const model = importDdl(`CREATE TABLE ticket (
      ticket_id INTEGER NOT NULL, assigned_to_customer_id INTEGER, PRIMARY KEY (ticket_id),
      FOREIGN KEY (assigned_to_customer_id) REFERENCES customer (customer_id));`);
    const ft = between(model, "Ticket", "Customer");
    expect(ft.name).toBe("Ticket is assigned to Customer");
    expect(ft.roles.map((r) => r.name)).toEqual(["is assigned to", "assigned to"]);
    expect(sentences(model, ft)).toEqual([
      "Ticket is assigned to Customer",
      "Customer has Ticket assigned to it",
    ]);
    expect(diagnosticsOn(model, ft)).toEqual([]);
  });

  it("of a ring reference read from the row to the row it names", () => {
    const model = importer.parse(`CREATE TABLE employee (
      employee_id INTEGER NOT NULL, manager_id INTEGER, PRIMARY KEY (employee_id),
      FOREIGN KEY (manager_id) REFERENCES employee (employee_id));`).model;
    const ft = model.factTypes.find((f) => f.name.startsWith("Employee references Employee"))!;
    expect(ft.name).toBe("Employee references Employee as manager");
    expect(ft.readings.map((r) => r.template)).toEqual([
      "{0} references {1} as manager",
      "{1} is manager of {0}",
    ]);
  });

  it("keep the constraints on the row's role: one target each, mandatory when NOT NULL", () => {
    const model = importDdl(`CREATE TABLE sales_order (
      order_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, PRIMARY KEY (order_id),
      FOREIGN KEY (customer_id) REFERENCES customer (customer_id));`);
    const ft = between(model, "SalesOrder", "Customer");
    const text = new Verbalizer().verbalizeModel(model)
      .filter((v) => v.sourceElementId !== ft.id && v.category === "constraint")
      .map((v) => v.text);
    expect(text).toEqual(expect.arrayContaining([
      "Each SalesOrder references at most one Customer.",
      "Each SalesOrder references at least one Customer.",
    ]));
  });
});
