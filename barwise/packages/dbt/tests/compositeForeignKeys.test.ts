/**
 * A model-level `foreign_key` constraint over several columns is one
 * reference, read wherever a `relationships` column is one
 * (composite-foreign-key-round-trip.spec.md). Before, the importer read no
 * `constraints:` at all, so such a reference came back as its columns'
 * values. The agreement with the DDL importer is cli's compositeKeyParity
 * test; this covers each rule on the dbt side.
 */
import type { OrmModel } from "@barwise/core";
import { describe, expect, it } from "vitest";
import { foldTestedReferences } from "../src/dbtMapping/testedReferences.js";
import { importDbtProject } from "../src/DbtProjectImporter.js";
import { parseDbtSchema } from "../src/DbtSchemaParser.js";
import { mapDbtToOrm } from "../src/DbtToOrmMapper.js";

const PERIOD = `models:
  - name: policy
    columns:
      - name: policy_id
        data_tests: [unique, not_null]
  - name: policy_period
    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [policy_id, term_number]
    columns:
      - name: policy_id
        data_tests: [not_null, { relationships: { to: "ref('policy')", field: policy_id } }]
      - name: term_number
        data_tests: [not_null]
      - name: starts
        data_tests: [not_null]
`;

const FK = `    constraints:
      - type: foreign_key
        columns: [policy_id, term_number]
        to: ref('policy_period')
        to_columns: [policy_id, term_number]
`;

/** A claim model referencing a period through both columns; `tests` adds model-level tests. */
const claim = (opts: { notNull?: boolean; tests?: string; } = {}) =>
  `${PERIOD}  - name: claim
${FK}${opts.tests ?? ""}    columns:
      - name: claim_id
        data_tests: [unique, not_null]
      - name: policy_id
${opts.notNull === false ? "" : "        data_tests: [not_null]\n"}      - name: term_number
        data_tests: [not_null]
`;

/** Each fact type a player plays in, by players and the roles its constraints fall on. */
function factsOf(model: OrmModel, player: string) {
  const id = model.getObjectTypeByName(player)!.id;
  return model.factTypes.filter((f) => f.roles.some((r) => r.playerId === id)).map((f) => ({
    players: f.roles.map((r) => model.getObjectType(r.playerId)!.name),
    constraints: f.internalConstraints.map((c) =>
      `${c.type} ${
        ("roleIds" in c ? c.roleIds : [c.roleId]).map((r) => f.roles.findIndex((x) => x.id === r))
          .join(",")
      }`
    ),
  }));
}

describe("the parser", () => {
  it("reads a foreign_key constraint over several columns, and no other constraint", () => {
    const doc = parseDbtSchema([`models:
  - name: claim
    constraints:
      - type: foreign_key
        columns: [policy_id, term_number]
        to: ref('policy_period')
        to_columns: [policy_id, term_number]
      - type: foreign_key
        columns: [policy_id]
        to: ref('policy')
      - type: primary_key
        columns: [claim_id]
      - type: foreign_key
        columns: [a, b]
    columns:
      - name: claim_id
`]);
    expect(doc.models[0]!.foreignKeys).toEqual([
      {
        columns: ["policy_id", "term_number"],
        to: "policy_period",
        toColumns: ["policy_id", "term_number"],
      },
    ]);
  });
});

describe("a multi-column foreign key outside the key", () => {
  it("is one reference, mandatory when every column is not_null, its columns no values", () => {
    const { model } = importDbtProject([claim()]);
    expect(factsOf(model, "Claim")).toEqual([
      {
        players: ["Claim", "ClaimId"],
        constraints: ["internal_uniqueness 1", "internal_uniqueness 0", "mandatory 0"],
      },
      {
        players: ["Claim", "PolicyPeriod"],
        constraints: ["internal_uniqueness 0", "mandatory 0"],
      },
    ]);
  });

  it("is optional when any column may be null", () => {
    const { model } = importDbtProject([claim({ notNull: false })]);
    expect(factsOf(model, "Claim")[1]).toEqual({
      players: ["Claim", "PolicyPeriod"],
      constraints: ["internal_uniqueness 0"],
    });
  });

  it("is one-to-one when a combination test names exactly its columns, which is no key", () => {
    const { model, report } = importDbtProject([claim({
      tests: `    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [term_number, policy_id]
`,
    })]);
    expect(factsOf(model, "Claim")[1]).toEqual({
      players: ["Claim", "PolicyPeriod"],
      constraints: ["internal_uniqueness 0", "mandatory 0", "internal_uniqueness 1"],
    });
    // Read, so neither a second candidate key nor a test left for review.
    expect(
      report.entries.filter((e) => e.modelName === "claim" && e.severity !== "info")
        .map((e) => e.message).filter((m) => /identifier|manual review/.test(m)),
    ).toEqual([]);
  });

  it("keeps its columns as values, with a gap, when its target has no entity", () => {
    const { model, report } = importDbtProject([
      claim().replace(
        "to: ref('policy_period')",
        "to: ref('unknown_model')",
      ),
    ]);
    expect(factsOf(model, "Claim").map((f) => f.players)).toEqual([
      ["Claim", "ClaimId"],
      ["Claim", "PolicyId"],
      ["Claim", "TermNumber"],
    ]);
    expect(report.entries.map((e) => e.message)).toContain(
      `Foreign key (policy_id, term_number) references model "unknown_model" which has no identifiable PK -- its columns are kept as values.`,
    );
  });
});

describe("a multi-column foreign key in a composite key", () => {
  const applies = (columns: string, key: string) =>
    `${PERIOD}  - name: coverage_applies
${FK}    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [${key}]
    columns:
${columns}`;
  const col = (name: string) => `      - name: ${name}\n        data_tests: [not_null]\n`;

  it("is one role, and its columns each record it, so no rename is reported", () => {
    const { model, report } = importDbtProject([applies(
      col("coverage_code") + col("policy_id") + col("term_number"),
      "coverage_code, policy_id, term_number",
    )]);
    expect(factsOf(model, "PolicyPeriod").map((f) => f.players)).toContainEqual([
      "CoverageCode",
      "PolicyPeriod",
    ]);
    expect(report.entries.filter((e) => / will export as /.test(e.message))).toEqual([]);
  });

  it("as the one role beside the key, is played by its own target, though its first column has another reference", () => {
    const { model } = importDbtProject([`${PERIOD}  - name: coverage
    columns:
      - name: coverage_code
        data_tests: [unique, not_null]
  - name: coverage_applies
${FK}    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [coverage_code, note]
    columns:
      - name: coverage_code
        data_tests: [not_null, { relationships: { to: "ref('coverage')", field: coverage_code } }]
${col("note")}      - name: policy_id
        data_tests: [not_null, { relationships: { to: "ref('policy')", field: policy_id } }]
${col("term_number")}`]);
    expect(factsOf(model, "PolicyPeriod").map((f) => f.players)).toContainEqual([
      "Coverage",
      "Note",
      "PolicyPeriod",
    ]);
  });

  it("sets the reference aside when it lies only partly inside the key, keeping the earlier reading", () => {
    // policy_id also has a relationships test, so the key reads as it did
    // before foreign_key constraints were read: one role per key column.
    const { model, report } = importDbtProject([applies(
      col("coverage_code")
        + "      - name: policy_id\n        data_tests: [not_null, { relationships: { to: \"ref('policy')\", field: policy_id } }]\n"
        + col("term_number"),
      "coverage_code, policy_id",
    )]);
    // term_number, the one column left, is the third role, as before.
    expect(factsOf(model, "Policy").map((f) => f.players)).toContainEqual([
      "CoverageCode",
      "Policy",
      "TermNumber",
    ]);
    expect(report.entries.map((e) => e.message)).toContain(
      "Foreign key (policy_id, term_number) lies partly inside the composite key (coverage_code, policy_id) or shares a key column with another reference; it is not read, and its columns are kept as values.",
    );
  });

  it("is an entity with a one-to-one reference when the key is exactly that one reference", () => {
    // As the DDL importer reads a table whose key is one foreign key.
    const { model, report } = importDbtProject([applies(
      col("policy_id") + col("term_number") + col("note"),
      "policy_id, term_number",
    )]);
    expect(model.getObjectTypeByName("CoverageApplies")?.referenceMode).toBe("coverage_applies_id");
    expect(factsOf(model, "CoverageApplies")).toContainEqual({
      players: ["CoverageApplies", "PolicyPeriod"],
      constraints: ["internal_uniqueness 0", "mandatory 0", "internal_uniqueness 1"],
    });
    expect(
      report.entries.filter((e) => e.modelName === "coverage_applies" && e.severity === "gap")
        .map((e) => e.message).filter((m) => /identifier/.test(m)),
    ).toEqual([]);
  });
});

describe("relationships tests on several columns that together name a target's key", () => {
  // barwise-tjg: before, each test was read as its own reference to a
  // single key column, so a composite reference written the older way
  // (one relationships test per column) became two references, neither to
  // the target's identifier.
  const rel = (to: string, field: string) =>
    `{ relationships: { to: "ref('${to}')", field: ${field} } }`;
  const perColumn = (
    name: string,
    columns: string,
    tests = "",
  ) =>
    `  - name: ${name}
${tests}    columns:
${columns}`;
  const period = (name: string, extra = "") =>
    `      - name: ${name}\n        data_tests: [not_null, ${
      rel("policy_period", name)
    }${extra}]\n`;
  const plain = (name: string) => `      - name: ${name}\n        data_tests: [not_null]\n`;
  const allFacts = (model: OrmModel) =>
    model.objectTypes.map((o) => o.name).sort().map((n) => ({ n, facts: factsOf(model, n) }));

  it("is one reference to that key, read as the foreign_key constraint reads it", () => {
    const viaTests = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + period("policy_id") + period("term_number"),
      )
    }`]);
    expect(allFacts(viaTests.model)).toEqual(allFacts(importDbtProject([claim()]).model));
    expect(viaTests.report.entries.map((e) => e.message)).toContain(
      `Columns (policy_id, term_number) together name the key (policy_id, term_number) of model "policy_period": read as one foreign key over those columns.`,
    );
  });

  it("matches the key by field, whatever order the columns come in", () => {
    const { model, report } = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + period("term_number") + period("policy_id"),
      )
    }`]);
    expect(allFacts(model)).toEqual(allFacts(importDbtProject([claim()]).model));
    // Each column stands beside the key field it names, so an export writes
    // columns and to_columns in pairs that agree.
    expect(report.entries.map((e) => e.message)).toContain(
      `Columns (policy_id, term_number) together name the key (policy_id, term_number) of model "policy_period": read as one foreign key over those columns.`,
    );
  });

  it("inside a composite key, gives the fact the foreign_key constraint gives", () => {
    const key = `    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [coverage_code, policy_id, term_number]
`;
    const coverage = `  - name: coverage
    columns:
      - name: coverage_code
        data_tests: [unique, not_null]
`;
    const coverageCode = `      - name: coverage_code\n        data_tests: [not_null, ${
      rel("coverage", "coverage_code")
    }]\n`;
    const viaTests = importDbtProject([
      `${PERIOD}${coverage}${
        perColumn(
          "coverage_applies",
          coverageCode + period("policy_id") + period("term_number"),
          key,
        )
      }`,
    ]);
    const viaConstraint = importDbtProject([`${PERIOD}${coverage}${
      perColumn(
        "coverage_applies",
        coverageCode + plain("policy_id") + plain("term_number"),
        FK + key,
      )
    }`]);
    expect(allFacts(viaTests.model)).toEqual(allFacts(viaConstraint.model));
    expect(factsOf(viaTests.model, "PolicyPeriod").map((f) => f.players)).toContainEqual([
      "Coverage",
      "PolicyPeriod",
    ]);
  });

  it("stays one reference per column when the fields are not the whole key", () => {
    // One test only: a reference to one key column, as before.
    const { model, report } = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + period("policy_id") + plain("term_number"),
      )
    }`]);
    // term_number, untested, stays a value beside the one-column reference.
    expect(factsOf(model, "Claim").map((f) => f.players)).toContainEqual([
      "Claim",
      "TermNumber",
    ]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toEqual([]);
  });

  it("is one reference when a foreign_key constraint states it too", () => {
    const both = claim().replace(
      "      - name: policy_id\n        data_tests: [not_null]\n      - name: term_number\n        data_tests: [not_null]\n",
      () => period("policy_id") + period("term_number"),
    );
    expect(both).not.toBe(claim());
    expect(allFacts(importDbtProject([both]).model)).toEqual(
      allFacts(importDbtProject([claim()]).model),
    );
  });

  it("as the whole of its model's key, gives the one-to-one reference the constraint gives", () => {
    // The shape the first review of barwise-tjg found broken: a key that is
    // one reference is read only where every phase sees a foreign key.
    const key = `    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [policy_id, term_number]
`;
    const viaTests = importDbtProject([
      `${PERIOD}${
        perColumn("period_detail", period("policy_id") + period("term_number") + plain("note"), key)
      }`,
    ]);
    const viaConstraint = importDbtProject([
      `${PERIOD}${
        perColumn(
          "period_detail",
          plain("policy_id") + plain("term_number") + plain("note"),
          FK + key,
        )
      }`,
    ]);
    expect(allFacts(viaTests.model)).toEqual(allFacts(viaConstraint.model));
    expect(factsOf(viaTests.model, "PeriodDetail").map((f) => f.players)).toContainEqual([
      "PeriodDetail",
      "PolicyPeriod",
    ]);
  });

  it("is not read as a reference to the key of a target identified by one column", () => {
    // policy_period here has its own identifier; (policy_id, term_number)
    // is only an alternate uniqueness, so tests naming it stay per column.
    const withId = PERIOD.replace(
      "    columns:\n      - name: policy_id\n        data_tests: [not_null, { relationships",
      () =>
        "    columns:\n      - name: policy_period_id\n        data_tests: [unique, not_null]\n      - name: policy_id\n        data_tests: [not_null, { relationships",
    );
    expect(withId).not.toBe(PERIOD);
    const { report } = importDbtProject([`${withId}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + period("policy_id") + period("term_number"),
      )
    }`]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toEqual([]);
  });

  it("is read as one reference when the target declares the composite key beside a unique column", () => {
    // A declared key wins over a column both unique and not_null, as it does
    // when analyzeModels chooses the target's identifier.
    const declared = PERIOD.replace(
      "  - name: policy_period\n",
      () =>
        "  - name: policy_period\n    constraints:\n      - type: primary_key\n        columns: [policy_id, term_number]\n",
    ).replace(
      "      - name: starts\n",
      () =>
        "      - name: period_code\n        data_tests: [unique, not_null]\n      - name: starts\n",
    );
    expect(declared).toContain("period_code");
    expect(declared).toContain("primary_key");
    const { report } = importDbtProject([`${declared}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + period("policy_id") + period("term_number"),
      )
    }`]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toHaveLength(1);
  });

  it("reads a referrer the same whichever way its target spells its own reference", () => {
    // period_detail is keyed by exactly one reference to policy_period;
    // claim_detail's tests name period_detail's columns. Whether they fold
    // is decided on period_detail as read, not as written.
    const key = `    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [policy_id, term_number]
`;
    const detail = (r: string) =>
      `      - name: ${r}\n        data_tests: [not_null, ${rel("period_detail", r)}]\n`;
    const claimDetail = perColumn(
      "claim_detail",
      "      - name: claim_id\n        data_tests: [unique, not_null]\n" + detail("policy_id")
        + detail("term_number"),
    );
    const viaTests = importDbtProject([
      `${PERIOD}${
        perColumn("period_detail", period("policy_id") + period("term_number") + plain("note"), key)
      }${claimDetail}`,
    ]);
    const viaConstraint = importDbtProject([
      `${PERIOD}${
        perColumn(
          "period_detail",
          plain("policy_id") + plain("term_number") + plain("note"),
          FK + key,
        )
      }${claimDetail}`,
    ]);
    expect(allFacts(viaTests.model)).toEqual(allFacts(viaConstraint.model));
  });

  it("stays a reference per column when its columns lie partly inside the model's own key", () => {
    // Folded, the composite-key rule would set the foreign key aside and keep
    // its columns as values, losing the references they had.
    const { model, report } = importDbtProject([`${PERIOD}${
      perColumn(
        "coverage_applies",
        plain("coverage_code") + period("policy_id") + period("term_number"),
        `    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [coverage_code, policy_id]
`,
      )
    }`]);
    const messages = report.entries.map((e) => e.message);
    expect(messages.filter((m) => /together name|is not read/.test(m))).toEqual([]);
    expect(model.getObjectTypeByName("PolicyPeriod")).toBeDefined();
  });

  it("reads the constraint, and reports it, when the tests pair its columns otherwise", () => {
    const crossed = FK.replace(
      "to_columns: [policy_id, term_number]",
      () => "to_columns: [term_number, policy_id]",
    );
    expect(crossed).not.toBe(FK);
    const { model, report } = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n" + period("policy_id")
          + period("term_number"),
        crossed,
      )
    }`]);
    expect(report.entries.filter((e) => e.severity === "warning").map((e) => e.message))
      .toContain(
        `Columns (policy_id, term_number) have relationships tests that pair them with the key (policy_id, term_number) of model "policy_period" otherwise than the foreign_key constraint over them does; the constraint is read.`,
      );
    expect(factsOf(model, "Claim").map((f) => f.players)).toEqual([
      ["Claim", "ClaimId"],
      ["Claim", "PolicyPeriod"],
    ]);
  });

  it("folds a model's tests to its own key, a reference cycle, once", () => {
    // A period that supersedes an earlier one names its own key: the target
    // is the model being read, so it is read as written, not recursed into.
    const selfRef = PERIOD.replace(
      "      - name: starts\n",
      () =>
        `      - name: prior_policy_id\n        data_tests: [${
          rel("policy_period", "policy_id")
        }]\n`
        + `      - name: prior_term_number\n        data_tests: [${
          rel("policy_period", "term_number")
        }]\n`
        + "      - name: starts\n",
    );
    expect(selfRef).toContain("prior_term_number");
    const { report } = importDbtProject([selfRef]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toEqual([
        `Columns (prior_policy_id, prior_term_number) together name the key (policy_id, term_number) of model "policy_period": read as one foreign key over those columns.`,
      ]);
  });

  it("folds them when the model's combination test is no key, since one column identifies it", () => {
    // claim is identified by claim_id; (coverage_code, policy_id) is only an
    // alternate uniqueness, so policy_id lying inside it does not count.
    const { report } = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n" + plain("coverage_code")
          + period("policy_id") + period("term_number"),
        `    data_tests:
      - dbt_utils.unique_combination_of_columns:
          combination_of_columns: [coverage_code, policy_id]
`,
      )
    }`]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toHaveLength(1);
  });

  it("removes only the folded test from a column, and keeps two models of one name", () => {
    const claimWith = (extra: string) =>
      perColumn(
        "claim",
        `      - name: policy_id\n        data_tests: [${rel("policy_period", "policy_id")}, ${
          rel("policy", "policy_id")
        }]\n` + period("term_number") + extra,
      );
    const doc = parseDbtSchema([`${PERIOD}${claimWith("")}${claimWith(plain("note"))}`]);
    const read = foldTestedReferences(doc).doc.models.filter((m) => m.name === "claim");
    expect(read.map((m) => m.columns.map((c) => c.name))).toEqual([
      ["policy_id", "term_number"],
      ["policy_id", "term_number", "note"],
    ]);
    expect(read[0]!.columns[0]!.tests).toEqual([
      { type: "relationships", to: "policy", field: "policy_id" },
    ]);
  });

  it("keeps another test to the same target on a folded column", () => {
    const doc = parseDbtSchema([`${PERIOD}${
      perColumn(
        "claim",
        `      - name: policy_id\n        data_tests: [${rel("policy_period", "policy_id")}, ${
          rel("policy_period", "term_number")
        }]\n` + period("term_number"),
      )
    }`]);
    const claimModel = foldTestedReferences(doc).doc.models.find((m) => m.name === "claim")!;
    expect(claimModel.columns[0]!.tests).toEqual([
      { type: "relationships", to: "policy_period", field: "term_number" },
    ]);
  });

  it("takes the pairing from the tests when the constraint names no target columns", () => {
    const unpaired = FK.replace("        to_columns: [policy_id, term_number]\n", () => "");
    expect(unpaired).not.toBe(FK);
    const doc = parseDbtSchema([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n" + period("term_number")
          + period("policy_id"),
        unpaired,
      )
    }`]);
    const { doc: read, conflicts } = foldTestedReferences(doc);
    expect(conflicts).toEqual([]);
    expect(read.models.find((m) => m.name === "claim")!.foreignKeys).toEqual([
      {
        columns: ["policy_id", "term_number"],
        to: "policy_period",
        toColumns: ["policy_id", "term_number"],
      },
    ]);
  });

  it("leaves the parsed project it is given unchanged", () => {
    const doc = parseDbtSchema([
      `${PERIOD}${perColumn("claim", period("policy_id") + period("term_number"))}`,
    ]);
    const before = JSON.stringify(doc);
    mapDbtToOrm(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("reports nothing merged for one test to a model keyed by one column", () => {
    const { report } = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + `      - name: policy_id\n        data_tests: [not_null, ${
            rel("policy", "policy_id")
          }]\n`,
      )
    }`]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toEqual([]);
  });

  it("stays one reference per column when two columns name the same field", () => {
    const { report } = importDbtProject([`${PERIOD}${
      perColumn(
        "claim",
        "      - name: claim_id\n        data_tests: [unique, not_null]\n"
          + period("policy_id")
          + `      - name: prior_policy_id\n        data_tests: [${
            rel("policy_period", "policy_id")
          }]\n`
          + plain("term_number"),
      )
    }`]);
    expect(report.entries.map((e) => e.message).filter((m) => /together name/.test(m)))
      .toEqual([]);
  });
});
