/**
 * A junction table imported from DDL is named from its fact type's
 * reading, which can carry a comma ("SalesOrder, Product and Quantity have
 * order line"). The Avro and OpenAPI exporters wrote its PascalCase name as
 * the record name and the components key as is, and both formats refuse a
 * comma there (barwise-2oq). Each now writes a valid, distinct name and
 * keeps the table's notes on it. The table's own name is the rest of
 * barwise-2oq and is not changed here.
 */
import type { RelationalSchema } from "@barwise/core/mapping";
import { describe, expect, it } from "vitest";
import { AvroExportFormat } from "../src/avro/AvroExportFormat.js";
import { AVRO_NAME } from "../src/avro/avroNames.js";
import { DdlImportFormat } from "../src/ddl/DdlImportFormat.js";
import { OpenApiExportFormat } from "../src/openapi/OpenApiExportFormat.js";
import { renderOpenApi } from "../src/openapi/renderOpenApi.js";

const DDL = `CREATE TABLE sales_order (order_number INTEGER PRIMARY KEY);
CREATE TABLE product (sku VARCHAR(20) PRIMARY KEY);
CREATE TABLE order_line (
  order_number INTEGER NOT NULL REFERENCES sales_order(order_number),
  sku VARCHAR(20) NOT NULL REFERENCES product(sku),
  quantity INTEGER NOT NULL,
  PRIMARY KEY (order_number, sku)
);`;

const COMPONENT_NAME = /^[A-Za-z0-9.\-_]+$/;

function model() {
  return new DdlImportFormat().parse(DDL).model;
}

interface AvroRecord {
  name: string;
  doc?: string;
}

describe("a junction table named from its reading exports under valid names (barwise-2oq)", () => {
  it("writes valid Avro record and file names, and says which table a renamed record is", () => {
    const { files } = new AvroExportFormat().export(model());
    const records = files!.map((f) => ({ file: f.name, ...(JSON.parse(f.content) as AvroRecord) }));
    // The case this is about: a name with a comma in it, repaired.
    const line = records.find((r) => r.name.includes("OrderLine"))!;
    expect(line.name).toBe("SalesOrder_ProductAndQuantityOrderLine");
    expect(line.file).toBe("SalesOrder_ProductAndQuantityOrderLine.avsc");
    expect(line.doc).toContain('The table "sales_order,_product_and_quantity_order_line".');
    // The table's notes reach the renamed record.
    expect(line.doc).toContain("Composite primary key (order_number, sku)");
    for (const r of records) expect(r.name).toMatch(AVRO_NAME);
    // A name Avro accepts is not touched, and says nothing.
    const order = records.find((r) => r.name === "SalesOrder")!;
    expect(order.doc ?? "").not.toContain("The table");
  });

  it("writes valid OpenAPI components keys, and every reference names one", () => {
    const { text } = new OpenApiExportFormat().export(model());
    const spec = JSON.parse(text) as { components: { schemas: Record<string, unknown>; }; };
    const keys = Object.keys(spec.components.schemas);
    for (const k of keys) expect(k).toMatch(COMPONENT_NAME);
    expect(keys).toContain("SalesOrder_ProductAndQuantityOrderLine");
    // The table's notes reach the renamed schema.
    const line = spec.components.schemas["SalesOrder_ProductAndQuantityOrderLine"] as {
      "x-barwise-annotations"?: { message: string; }[];
    };
    expect(line["x-barwise-annotations"]?.map((a) => a.message).join(" ")).toContain(
      "Composite primary key (order_number, sku)",
    );
    const refs = [...text.matchAll(/"#\/components\/schemas\/([^"]*)"/g)].map((m) => m[1]!);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(keys).toContain(r);
  });
});

describe("a reference to a renamed table names its new key (barwise-2oq)", () => {
  it("points an OpenAPI $ref at the repaired components key", () => {
    const column = (name: string) => ({
      name,
      dataType: "INTEGER",
      dataTypeDefaulted: false,
      nullable: false,
    });
    const schema: RelationalSchema = {
      sourceModelId: "test",
      tables: [
        {
          name: "a,_b",
          columns: [column("id")],
          primaryKey: { columnNames: ["id"] },
          foreignKeys: [],
          sourceElementId: "ft-ab",
        },
        {
          name: "c",
          columns: [column("id"), column("ab_id")],
          primaryKey: { columnNames: ["id"] },
          foreignKeys: [{
            columnNames: ["ab_id"],
            referencedTable: "a,_b",
            referencedColumns: ["id"],
          }],
          sourceElementId: "ot-c",
        },
      ],
    };
    const spec = renderOpenApi(schema) as unknown as {
      components: { schemas: Record<string, { properties: Record<string, { $ref?: string; }>; }>; };
    };
    expect(Object.keys(spec.components.schemas)).toEqual(["A_B", "C"]);
    expect(spec.components.schemas["C"]!.properties["ab_id"]!.$ref).toBe(
      "#/components/schemas/A_B",
    );
  });
});
