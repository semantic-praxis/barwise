/**
 * An identifier a target dialect reserves is quoted wherever the DDL export
 * writes it (barwise-rck): an entity named Order exported as
 * `CREATE TABLE order (`, which no engine runs.
 */
import { RelationalMapper } from "@barwise/core/mapping";
import { describe, expect, it } from "vitest";
import { DdlExportFormat } from "../src/ddl/DdlExportFormat.js";
import { DdlImportFormat } from "../src/ddl/DdlImportFormat.js";
import { renderDdl } from "../src/ddl/renderDdl.js";
import { identifierFor, quoteIdent } from "../src/ddl/sqlIdentifiers.js";
import { renderPopulationAsSql } from "../src/population/populationRenderer.js";
import { ModelBuilder } from "./helpers/ModelBuilder.js";

/** Order, User and Group: the first entities many users model. */
function reservedModel() {
  return new ModelBuilder("Shop")
    .withEntityType("User", { referenceMode: "user_id" })
    .withEntityType("Group", { referenceMode: "group_code" })
    .withEntityType("Order", { referenceMode: "order_number" })
    .withValueType("Window", { valueConstraint: { values: ["am", "pm"] } })
    .withBinaryFactType("User places Order", {
      role1: { player: "User", name: "places" },
      role2: { player: "Order", name: "is placed by" },
      uniqueness: "role2",
      mandatory: "role2",
    })
    .withBinaryFactType("User belongs to Group", {
      role1: { player: "User", name: "belongs to" },
      role2: { player: "Group", name: "has member" },
      uniqueness: "role1",
    })
    .withBinaryFactType("Order ships in Window", {
      role1: { player: "Order", name: "ships in" },
      role2: { player: "Window", name: "is of" },
      uniqueness: "role1",
    })
    .build();
}

describe("quoteIdent", () => {
  it("quotes a name the set holds, or one that is not plain lower case", () => {
    const reserved = new Set(["order"]);
    expect(quoteIdent("order", reserved)).toBe('"order"');
    expect(quoteIdent("order_number", reserved)).toBe("order_number");
    expect(quoteIdent("Order", reserved)).toBe('"Order"');
    expect(quoteIdent('a"b')).toBe('"a""b"');
  });

  it("quotes no plain name when given no set", () => {
    expect(quoteIdent("order")).toBe("order");
  });
});

describe("identifierFor", () => {
  it("quotes the words each dialect reserves, and only those", () => {
    // user is reserved in PostgreSQL and not in Snowflake; account the reverse.
    const cases: Array<[string, string, string]> = [
      ["ansi", "user", '"user"'],
      ["ansi", "account", '"account"'],
      ["postgres", "user", '"user"'],
      ["postgres", "account", "account"],
      ["redshift", "order", '"order"'],
      // Redshift keeps its own list: tag and timestamp, but not window.
      ["redshift", "tag", '"tag"'],
      ["redshift", "timestamp", '"timestamp"'],
      ["redshift", "window", "window"],
      ["postgres", "tag", "tag"],
      ["ansi", "tag", '"tag"'],
      ["snowflake", "account", '"account"'],
      ["snowflake", "user", "user"],
      ["snowflake", "order", '"order"'],
    ];
    for (const [dialect, name, written] of cases) {
      expect(identifierFor(dialect)(name), `${dialect} ${name}`).toBe(written);
    }
  });

  it("treats a name that is not a dialect as having no reserved words", () => {
    expect(identifierFor("constructor")("order")).toBe("order");
    expect(identifierFor("toString")("order")).toBe("order");
  });

  it("leaves the backtick dialects as they were", () => {
    // A double-quoted name is not an identifier in MySQL's default mode, so
    // quoting there would break output that runs today (follow-up filed).
    for (const dialect of ["mysql", "bigquery", "databricks"]) {
      expect(identifierFor(dialect)("order")).toBe("order");
      expect(identifierFor(dialect)("Order")).toBe('"Order"');
    }
  });
});

describe("DDL export of reserved names", () => {
  const quoted: Record<string, readonly string[]> = {
    ansi: ["order", "user", "group"],
    postgres: ["order", "user", "group"],
    snowflake: ["order", "group"],
  };
  for (const [dialect, names] of Object.entries(quoted)) {
    it(`quotes ${names.join(", ")} in every clause (${dialect})`, () => {
      const ddl = new DdlExportFormat()
        .export(reservedModel(), { annotate: false, dialect })
        .text;
      for (const name of names) {
        expect(ddl).toContain(`CREATE TABLE "${name}" (`);
        expect(ddl).not.toMatch(new RegExp(`CREATE TABLE ${name} \\(`));
        expect(ddl).not.toMatch(new RegExp(`REFERENCES ${name} \\(`));
      }
      expect(ddl).toContain('REFERENCES "group" (group_code)');
      expect(ddl).toContain('  "window" TEXT');
      // The routed CHECK names its column as the column list does; Snowflake
      // has no CHECK, so there it is a comment.
      if (dialect !== "snowflake") {
        expect(ddl).toContain(`CHECK ("window" IN ('am', 'pm'))`);
      }
    });
  }

  it("writes no double quotes around a reserved word for MySQL", () => {
    // MySQL reads "order" as a string literal in its default mode; its own
    // quote is a backtick, which this renderer does not write yet.
    const ddl = new DdlExportFormat()
      .export(reservedModel(), { annotate: false, dialect: "mysql" })
      .text;
    expect(ddl).not.toContain('"order"');
  });

  it("writes the sample INSERTs names with the dialect rule", () => {
    // Only a fact type with a table of its own gets INSERTs, and no reserved
    // word names one here, so a marker shows the rule reached every name.
    const model = new ModelBuilder("Shop")
      .withEntityType("Order", { referenceMode: "order_number" })
      .withEntityType("Window", { referenceMode: "window_code" })
      .withBinaryFactType("Order ships in Window", {
        role1: { player: "Order", name: "ships in" },
        role2: { player: "Window", name: "is of" },
        uniqueness: "spanning",
      })
      .build();
    const ft = model.getFactTypeByName("Order ships in Window");
    if (!ft) throw new Error("fact type not found");
    model.addPopulation({ factTypeId: ft.id }).addInstance({
      roleValues: { [ft.roles[0]!.id]: "o1", [ft.roles[1]!.id]: "am" },
    });
    const schema = new RelationalMapper().map(model);
    const marked = (n: string) => `<${n}>`;
    const insert = "INSERT INTO <order_ships_in_window> (<order_number>, <window_code>) VALUES";
    expect(renderPopulationAsSql(model, schema, marked)).toContain(insert);
    expect(renderDdl(schema, model, { identifier: marked })).toContain(insert);
    const ddl = new DdlExportFormat()
      .export(model, { annotate: false, dialect: "postgres", includeExamples: true })
      .text;
    expect(ddl).toContain("INSERT INTO order_ships_in_window (order_number, window_code)");
  });

  it("reads back with the names it wrote", () => {
    const ddl = new DdlExportFormat()
      .export(reservedModel(), { annotate: false, dialect: "postgres" })
      .text;
    const { model } = new DdlImportFormat().parse(ddl);
    const names = model.objectTypes.map((o) => o.name);
    expect(names).toEqual(expect.arrayContaining(["Order", "User", "Group", "Window"]));
    // The quoted CHECK still reads back as Window's value constraint.
    const window = model.getObjectTypeByName("Window");
    expect(window?.kind === "value" ? window.valueConstraint?.values : undefined)
      .toEqual(["am", "pm"]);
  });
});
