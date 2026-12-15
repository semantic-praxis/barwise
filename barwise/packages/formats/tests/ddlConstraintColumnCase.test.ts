/**
 * A table constraint that spells a column in another case than the
 * column's definition names that column, as SQL reads unquoted names.
 * Each of the three table constraints used to drop the column it named
 * without a word (barwise-sl4).
 */
import type { OrmModel } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { DdlImportFormat } from "../src/ddl/DdlImportFormat.js";

const ddl = new DdlImportFormat();

/** Each fact type as its players' names, joined by "-". */
function facts(model: OrmModel): string[] {
  const name = (id: string) => model.getObjectType(id)?.name ?? "?";
  return model.factTypes.map((f) => f.roles.map((r) => name(r.playerId)).join("-")).sort();
}

/** How many internal uniqueness constraints the fact type `players` has. */
function uniquenessCount(model: OrmModel, players: string): number {
  const name = (id: string) => model.getObjectType(id)?.name ?? "?";
  const ft = model.factTypes.find((f) =>
    f.roles.map((r) => name(r.playerId)).join("-") === players
  );
  return ft?.internalConstraints.filter((c) => c.type === "internal_uniqueness").length ?? -1;
}

const region = `CREATE TABLE region (region_id INT PRIMARY KEY, name VARCHAR(10));`;

describe("a table constraint naming a column in another case", () => {
  it("imports a FOREIGN KEY as the relationship it declares", () => {
    const { model, warnings } = ddl.parse(`${region}
      CREATE TABLE network_device (
        device_id INT PRIMARY KEY, site_id INT,
        FOREIGN KEY (SITE_ID) REFERENCES region (region_id));`);
    expect(facts(model)).toContain("Region-NetworkDevice");
    expect(model.objectTypes.map((o) => o.name)).not.toContain("SiteId");
    expect(warnings).toEqual([]);
  });

  it("reads the same relationship with --infer-references", () => {
    const { model } = ddl.parse(
      `${region}
      CREATE TABLE network_device (
        device_id INT PRIMARY KEY, site_id INT,
        FOREIGN KEY (SITE_ID) REFERENCES region (region_id));`,
      { inferReferences: true },
    );
    expect(facts(model)).toContain("Region-NetworkDevice");
    expect(model.objectTypes.map((o) => o.name)).not.toContain("SiteId");
  });

  it("imports a PRIMARY KEY as the entity's reference mode", () => {
    const { model, warnings } = ddl.parse(
      `CREATE TABLE ticket (id INT, code VARCHAR(10), PRIMARY KEY (ID));`,
    );
    expect(model.objectTypes.find((o) => o.name === "Ticket")?.referenceMode).toBe("id");
    expect(warnings).toEqual([]);
  });

  it("imports a UNIQUE as uniqueness on the column's value", () => {
    const { model } = ddl.parse(
      `CREATE TABLE ticket (id INT PRIMARY KEY, code VARCHAR(10) NOT NULL, UNIQUE (CODE));`,
    );
    // One uniqueness for each ticket having at most one code, and one for
    // the UNIQUE: each code is of at most one ticket.
    expect(uniquenessCount(model, "Ticket-Code")).toBe(2);
  });

  it("reads a composite key and its foreign keys in mixed case as it reads them in one", () => {
    const prerequisite = (key: string, first: string, second: string) =>
      ddl.parse(`CREATE TABLE course (course_id INT PRIMARY KEY, title VARCHAR(80));
        CREATE TABLE prerequisite (course_id INT NOT NULL, requires_course_id INT NOT NULL,
          PRIMARY KEY (${key}),
          FOREIGN KEY (${first}) REFERENCES course (course_id),
          FOREIGN KEY (${second}) REFERENCES course (course_id));`);
    const read = (r: ReturnType<typeof prerequisite>) => ({
      facts: facts(r.model),
      objectified: r.model.objectifiedFactTypes.length,
      warnings: r.warnings,
    });
    const lower = read(
      prerequisite("course_id, requires_course_id", "course_id", "requires_course_id"),
    );
    expect(lower.facts).toContain("Course-Course");
    expect(read(prerequisite("COURSE_ID, Requires_Course_Id", "Course_Id", "REQUIRES_COURSE_ID")))
      .toEqual(lower);
  });

  it("reads a name two columns share without case as written, and says so", () => {
    // Without case the name matches both columns. The parser does not keep
    // whether it was quoted, so which one the database reads is unknown
    // here (sql-identifier-case.spec.md, workstream 2): it is read as its
    // exact match, and one column is the reference while the other stays
    // an attribute.
    const { model, warnings } = ddl.parse(`${region}
      CREATE TABLE device (
        device_id INT PRIMARY KEY, "site_ref" INT, "SITE_REF" INT,
        FOREIGN KEY ("SITE_REF") REFERENCES region (region_id));`);
    expect(facts(model)).toEqual(expect.arrayContaining(["Device-SiteRef", "Region-Device"]));
    expect(warnings).toEqual([
      `Table "device": "SITE_REF" names columns "site_ref" and "SITE_REF", which differ only `
      + `in case; it is read as "SITE_REF", its exact spelling, though the database may read `
      + `another.`,
    ]);
  });

  it("warns once when a name two columns share matches neither exactly", () => {
    const { model, warnings } = ddl.parse(`${region}
      CREATE TABLE device (
        device_id INT, "site_ref" INT, "SITE_REF" INT, PRIMARY KEY (device_id),
        UNIQUE (Site_Ref), FOREIGN KEY (Site_Ref) REFERENCES region (region_id));`);
    expect(facts(model)).not.toContain("Region-Device");
    // One warning for the name, though the UNIQUE and the FOREIGN KEY both
    // name it.
    expect(warnings.filter((w) => /differ only in case/.test(w))).toEqual([
      `Table "device": "Site_Ref" names columns "site_ref" and "SITE_REF", which differ only `
      + `in case; it matches none of them exactly, so it is read as no column of the table.`,
    ]);
  });
});
