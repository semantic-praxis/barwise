/**
 * The DDL export creates each table before any table that references it
 * (barwise-cwg). The schema lists tables in the order the mapper reached
 * them, and PostgreSQL and most engines check a referenced table at CREATE
 * time, so
 * `sales_order ... REFERENCES store` before `CREATE TABLE store` failed.
 */
import type { ForeignKey, Table } from "@barwise/core/mapping";
import { SQL_DIALECTS } from "@barwise/core/sql";
import { describe, expect, it } from "vitest";
import { creationOrder } from "../src/ddl/creationOrder.js";
import { DdlExportFormat } from "../src/ddl/DdlExportFormat.js";
import { DdlImportFormat } from "../src/ddl/DdlImportFormat.js";
import { IDENT, lastPart } from "../src/ddl/sqlIdentifiers.js";
import { exampleCorpus } from "./helpers/exampleCorpus.js";

// A table name as the export writes it, bare or quoted ("order", "Order Line").
const NAME = `(${IDENT})`;
const nameOf = (written: string) => lastPart(written);

/**
 * Each reference in `ddl` that names a table not yet created, read in file
 * order the way an engine runs it. An ALTER TABLE needs both of its tables.
 */
function forwardReferences(ddl: string): string[] {
  const created = new Set<string>();
  const problems: string[] = [];
  let current: string | undefined;
  for (const line of ddl.split("\n")) {
    const create = new RegExp(`^CREATE TABLE ${NAME} \\($`).exec(line);
    if (create) {
      current = nameOf(create[1]!);
      continue;
    }
    const alter = new RegExp(`^ALTER TABLE ${NAME} ADD FOREIGN KEY .* REFERENCES ${NAME} \\(`)
      .exec(line);
    if (alter) {
      for (const t of [nameOf(alter[1]!), nameOf(alter[2]!)]) {
        if (!created.has(t)) {
          problems.push(`ALTER TABLE ${nameOf(alter[1]!)} names ${t} before it exists`);
        }
      }
      continue;
    }
    const ref = current && new RegExp(`REFERENCES ${NAME} \\(`).exec(line);
    const target = ref ? nameOf(ref[1]!) : undefined;
    if (target && target !== current && !created.has(target)) {
      problems.push(`${current} references ${target} before it exists`);
    }
    if (line === ");" && current) {
      created.add(current);
      current = undefined;
    }
  }
  return problems;
}

const table = (name: string, ...refs: string[]): Table => ({
  name,
  columns: [],
  primaryKey: { columnNames: [] },
  foreignKeys: refs.map((r): ForeignKey => ({
    columnNames: [`${r}_id`],
    referencedTable: r,
    referencedColumns: [`${r}_id`],
  })),
} as unknown as Table);

describe("creationOrder", () => {
  it("keeps the schema's order when nothing waits", () => {
    const { order, deferred } = creationOrder([table("a"), table("b", "a"), table("c")]);
    expect(order.map((t) => t.name)).toEqual(["a", "b", "c"]);
    expect(deferred.size).toBe(0);
  });

  it("moves a table after the tables it references, and no further", () => {
    const { order } = creationOrder([table("a", "c"), table("b"), table("c")]);
    expect(order.map((t) => t.name)).toEqual(["b", "c", "a"]);
  });

  it("never waits on itself or on a table the schema does not hold", () => {
    const { order, deferred } = creationOrder([table("a", "a", "elsewhere"), table("b")]);
    expect(order.map((t) => t.name)).toEqual(["a", "b"]);
    expect(deferred.size).toBe(0);
  });

  it("breaks a cycle at a table on it, not at one that only waits on it", () => {
    // x waits on the a-b cycle but is not on it: breaking at x would defer
    // x's key and a's as well.
    const tables = [table("x", "a"), table("a", "b"), table("b", "a")];
    const { order, deferred } = creationOrder(tables);
    expect(order.map((t) => t.name)).toEqual(["a", "x", "b"]);
    expect([...deferred]).toEqual([tables[1]!.foreignKeys[0]]);
  });

  it("breaks a cycle at the first table on it, deferring only its references into the cycle", () => {
    const tables = [table("a", "b", "z"), table("b", "a"), table("z")];
    const { order, deferred } = creationOrder(tables);
    expect(order.map((t) => t.name)).toEqual(["z", "a", "b"]);
    // a waits on b, which waits on a: a's reference to b is the one deferred.
    expect([...deferred]).toEqual([tables[0]!.foreignKeys[0]]);
  });
});

describe("over the examples and the trial kernels", () => {
  for (const dialect of SQL_DIALECTS) {
    it(`no table is referenced before it is created (${dialect})`, () => {
      let checked = 0;
      for (const { name, model } of exampleCorpus()) {
        const text = new DdlExportFormat().export(model, { dialect }).text;
        expect(forwardReferences(text), name).toEqual([]);
        checked++;
      }
      expect(checked).toBeGreaterThan(20);
    });
  }

  it("creates store before the sales order that references it (order-handover)", () => {
    const model = exampleCorpus().find((c) => c.name.endsWith("order-handover.orm.yaml"))!.model;
    const text = new DdlExportFormat().export(model, { annotate: false }).text;
    expect(text.indexOf("CREATE TABLE store (")).toBeGreaterThan(-1);
    expect(text.indexOf("CREATE TABLE store (")).toBeLessThan(
      text.indexOf("CREATE TABLE sales_order ("),
    );
  });

  it("detects a forward reference when there is one", () => {
    // The checker itself: the order the export used to write.
    expect(forwardReferences(
      "CREATE TABLE sales_order (\n  FOREIGN KEY (s) REFERENCES store (s)\n);\n"
        + "CREATE TABLE store (\n  s INT\n);",
    )).toEqual(["sales_order references store before it exists"]);
    expect(forwardReferences(
      'CREATE TABLE "Order Line" (\n  FOREIGN KEY (s) REFERENCES "Product Item" (s)\n);\n'
        + 'CREATE TABLE "Product Item" (\n  s INT\n);',
    )).toEqual(["Order Line references Product Item before it exists"]);
  });
});

describe("a reference cycle", () => {
  const employees = () =>
    exampleCorpus().find((c) => c.name.endsWith("employee-hierarchy.orm.yaml"))!.model;

  it("is closed by an ALTER TABLE once every table exists", () => {
    const text = new DdlExportFormat().export(employees(), { annotate: false }).text;
    expect(text).toContain(
      "ALTER TABLE employee ADD FOREIGN KEY (department_code) "
        + "REFERENCES department (department_code);",
    );
    expect(text).not.toMatch(/CREATE TABLE employee \([^;]*REFERENCES department/);
  });

  it("reads back with the reference, and no statement left unread", () => {
    const text = new DdlExportFormat().export(employees()).text;
    const { model, warnings } = new DdlImportFormat().parse(text);
    expect(warnings.filter((w) => /Statements not imported/.test(w))).toEqual([]);
    const employee = model.getObjectTypeByName("Employee")!;
    const department = model.getObjectTypeByName("Department")!;
    expect(model.factTypes.some((f) =>
      f.roles.some((r) => r.playerId === employee.id)
      && f.roles.some((r) => r.playerId === department.id)
    )).toBe(true);
  });

  it("marks the deferred key as the dialect marks an inline one", () => {
    const text = (dialect: string) =>
      new DdlExportFormat().export(employees(), { annotate: false, dialect }).text;
    expect(text("snowflake")).toContain(
      "REFERENCES department (department_code) NOT ENFORCED;",
    );
    // Redshift has no suffix: the note follows the statement.
    expect(text("redshift")).toMatch(
      /^ALTER TABLE employee ADD FOREIGN KEY .*REFERENCES department \(department_code\); -- .*redshift/m,
    );
  });

  it("reads back from every dialect with no statement left unread", () => {
    for (const dialect of SQL_DIALECTS) {
      const text = new DdlExportFormat().export(employees(), { dialect }).text;
      const { warnings } = new DdlImportFormat().parse(text);
      expect(warnings.filter((w) => /Statements not imported/.test(w)), dialect).toEqual([]);
    }
  });
});

describe("the DDL import reads ALTER TABLE ... ADD FOREIGN KEY", () => {
  it("with a constraint name and a schema, as the same key inline", () => {
    const store = "CREATE TABLE sales.store (store_code VARCHAR(5) PRIMARY KEY);";
    const names = (ddl: string) => {
      const { model, warnings } = new DdlImportFormat().parse(ddl);
      expect(warnings.filter((w) => /not imported/.test(w))).toEqual([]);
      return model.factTypes.map((f) => f.name).sort();
    };
    const inline = names(`${store}
      CREATE TABLE sales.sales_order (order_nr INT PRIMARY KEY, store_code VARCHAR(5),
        FOREIGN KEY (store_code) REFERENCES sales.store (store_code));`);
    const altered = names(`${store}
      CREATE TABLE sales.sales_order (order_nr INT PRIMARY KEY, store_code VARCHAR(5));
      ALTER TABLE sales.sales_order ADD CONSTRAINT fk_store
        FOREIGN KEY (store_code) REFERENCES sales.store (store_code);`);
    expect(altered).toEqual(inline);
    expect(names(`${store}
      CREATE TABLE sales.sales_order (order_nr INT PRIMARY KEY, store_code VARCHAR(5));`))
      .not.toEqual(inline);
  });

  const store = "CREATE TABLE store (store_code VARCHAR(5) PRIMARY KEY);";
  const notImported = (warnings: readonly string[]) =>
    warnings.filter((w) => /not imported/.test(w));

  it("names a key on a table the file does not create, once", () => {
    const { warnings } = new DdlImportFormat().parse(`${store}
      ALTER TABLE ghost ADD FOREIGN KEY (store_code) REFERENCES store (store_code);
    `);
    expect(notImported(warnings)).toEqual([
      "ALTER TABLE ghost adds a foreign key to a table the file does not create; not imported.",
    ]);
  });

  it("reads every key of one statement", () => {
    const { model, warnings } = new DdlImportFormat().parse(`${store}
      CREATE TABLE city (city_code VARCHAR(5) PRIMARY KEY);
      CREATE TABLE sales_order (order_nr INT PRIMARY KEY, store_code VARCHAR(5),
        city_code VARCHAR(5));
      ALTER TABLE sales_order ADD FOREIGN KEY (store_code) REFERENCES store (store_code),
        ADD CONSTRAINT fk_city FOREIGN KEY (city_code) REFERENCES city (city_code);
    `);
    expect(notImported(warnings)).toEqual([]);
    const order = model.getObjectTypeByName("SalesOrder")
      ?? model.getObjectTypeByName("Sales Order")!;
    const partners = model.factTypes
      .filter((f) => f.roles.some((r) => r.playerId === order.id))
      .flatMap((f) => f.roles.map((r) => model.getObjectType(r.playerId)?.name));
    expect(partners).toEqual(expect.arrayContaining(["Store", "City"]));
  });

  it("leaves a statement with another kind of change unread, and says so", () => {
    const { warnings } = new DdlImportFormat().parse(`${store}
      CREATE TABLE sales_order (order_nr INT PRIMARY KEY, store_code VARCHAR(5));
      ALTER TABLE sales_order ADD FOREIGN KEY (store_code) REFERENCES store (store_code),
        ADD COLUMN note VARCHAR(30);
    `);
    expect(notImported(warnings)).toEqual(["Statements not imported: ALTER TABLE (1)."]);
  });

  it("reads no ALTER from a string literal", () => {
    const { warnings } = new DdlImportFormat().parse(`${store}
      CREATE TABLE note (id INT PRIMARY KEY, body VARCHAR(200));
      INSERT INTO note VALUES (1, 'done; ALTER TABLE note ADD FOREIGN KEY (id) REFERENCES store (store_code);');
      ALTER TABLE store ADD COLUMN city VARCHAR(30);
    `);
    expect(notImported(warnings)).toEqual([
      "Statements not imported: INSERT INTO (1), ALTER TABLE (1).",
    ]);
  });

  it("still names an ALTER TABLE it does not read", () => {
    const { warnings } = new DdlImportFormat().parse(`
      CREATE TABLE store (store_code VARCHAR(5) PRIMARY KEY);
      ALTER TABLE store ADD COLUMN city VARCHAR(30);
    `);
    expect(warnings).toContain("Statements not imported: ALTER TABLE (1).");
  });
});
