/**
 * Analysis phase: identify PKs, FKs, and custom tests across models.
 */

import type { DbtModel } from "../DbtSchemaTypes.js";
import { DBT_KEY_TEST } from "../keyTest.js";
import {
  candidateKeysOf,
  combinationOf,
  compositeKeyOf,
  declaredKeyOf,
  isReferenceUniqueness,
  keyRolesOf,
  sameColumns,
} from "./compositeKeys.js";
import { findRelationshipTest, hasTest } from "./constraints.js";
import { type DbtMapperContext, referenceName, type RelationshipInfo } from "./context.js";

/**
 * A model's `relationships` tests as references. dbt states a reference
 * column by column, so a reference to a model keyed by a combination of
 * columns is several tests to that model. When the fields one model's
 * tests name on one target are exactly the target's composite key, each
 * key column once, those tests are one reference over their columns in
 * key order, read as a model-level `foreign_key` over the same columns is
 * (barwise-tjg). Any other set of tests, including two references to one
 * target that each name the whole key, stays a reference per column: which
 * columns pair up would be a guess.
 */
function testedReferences(ctx: DbtMapperContext, m: DbtModel): RelationshipInfo[] {
  const singles: { column: string; to: string; field: string; }[] = [];
  for (const col of m.columns) {
    const relTest = findRelationshipTest(col);
    if (relTest) singles.push({ column: col.name, to: relTest.to, field: relTest.field });
  }
  const merged = new Map<string, RelationshipInfo>();
  for (const to of new Set(singles.map((t) => t.to))) {
    const tests = singles.filter((t) => t.to === to);
    const target = ctx.doc.models.find((t) => t.name === to);
    const key = target ? compositeKeyOf(target) : undefined;
    const fields = tests.map((t) => t.field);
    const distinct = new Set(fields).size === fields.length;
    if (!key || !distinct || !sameColumns(fields, key)) continue;
    const columns = key.map((k) => tests.find((t) => t.field === k)!.column);
    merged.set(to, { columns, targetModelName: to, targetFields: [...key] });
    ctx.report.info(
      "relationship",
      m.name,
      `Columns (${columns.join(", ")}) together reference the key (${
        key.join(", ")
      }) of model "${to}": imported as one reference.`,
      columns[0],
    );
  }
  const found: RelationshipInfo[] = [];
  for (const t of singles) {
    const reference = merged.get(t.to);
    if (!reference) {
      found.push({ columns: [t.column], targetModelName: t.to, targetFields: [t.field] });
    } // Once, at its first column, and not at all when a foreign_key
    // constraint states the same reference, which is read in its place.
    else if (reference.columns[0] === t.column && !statedAsConstraint(m, reference)) {
      found.push(reference);
    }
  }
  return found;
}

function statedAsConstraint(m: DbtModel, r: RelationshipInfo): boolean {
  return m.foreignKeys.some((fk) =>
    fk.to === r.targetModelName && sameColumns(fk.columns, r.columns)
  );
}

export function analyzeModels(ctx: DbtMapperContext): void {
  for (const m of ctx.doc.models) {
    // The key: the one a primary_key constraint declares, else the first
    // column with both unique and not_null tests. Declared, a secondary
    // unique NOT NULL column is not taken for it (dbt-alternate-uniqueness.spec.md).
    // A declared key over several columns counts only as a key this
    // importer reads: a composite key, or exactly one foreign key. Any
    // other (values alone, barwise-alg) leaves the key to the tests.
    const notNull = (n: string) => m.columns.some((c) => c.name === n && hasTest(c, "not_null"));
    const declaredAny = declaredKeyOf(m);
    if (m.primaryKey && !declaredAny) {
      ctx.report.warning(
        "identifier",
        m.name,
        `The primary_key constraint names (${
          m.primaryKey.join(", ")
        }), and not every one is a column of the model; the key is found from its tests instead.`,
      );
    }
    const declaredReference = declaredAny !== undefined && declaredAny.length > 1
      && isReferenceUniqueness(m, declaredAny) && declaredAny.every(notNull);
    const declared = declaredAny
        && (declaredAny.length === 1 || compositeKeyOf(m) !== undefined || declaredReference)
      ? declaredAny
      : undefined;
    if (declaredAny && !declared) {
      ctx.report.warning(
        "identifier",
        m.name,
        `The primary_key constraint (${
          declaredAny.join(", ")
        }) is no key this importer reads; the key is found from its tests instead.`,
      );
    }
    const pkCol = declared
      ? (declared.length === 1 ? m.columns.find((c) => c.name === declared[0]) : undefined)
      : m.columns.find((c) => hasTest(c, "unique") && hasTest(c, "not_null"));

    // Find references: relationship columns, and foreign keys over
    // several columns, each one reference. Relationship columns that
    // together name a composite-key model's key are one reference.
    const found: RelationshipInfo[] = testedReferences(ctx, m);
    for (const fk of m.foreignKeys) {
      found.push({ columns: fk.columns, targetModelName: fk.to, targetFields: fk.toColumns });
    }
    // A composite key the DDL importer's reading declines (a foreign key
    // partly inside it, or one sharing a key column with another) keeps the
    // reading it had before such a foreign key was read at all: the foreign
    // key is set aside and its columns are values (PR review of barwise-ivl).
    const key = pkCol ? undefined : compositeKeyOf(m);
    const aside = key && !keyRolesOf(key, found)
      ? found.filter((r) => r.columns.length > 1 && r.columns.some((c) => key.includes(c)))
      : [];
    const rels = found.filter((r) => !aside.includes(r));
    for (const r of aside) {
      ctx.report.warning(
        "relationship",
        m.name,
        `Foreign key (${referenceName(r)}) lies partly inside the composite key (${
          key!.join(", ")
        }) or shares a key column with another reference; it is not read, and its columns are kept as values.`,
        r.columns[0],
      );
    }
    if (rels.length > 0) {
      ctx.relMap.set(m.name, rels);
    }

    // A model keyed only by a combination over exactly one foreign key's
    // columns is an entity with a key of its own and a one-to-one reference,
    // as the DDL importer reads a table whose key is one foreign key.
    const referenceKey = pkCol || key
      ? undefined
      : declared
      ? (declaredReference ? [...declared] : undefined)
      : m.modelTests.map(combinationOf).find((names) =>
        names !== undefined && isReferenceUniqueness(m, names) && names.every(notNull)
      );

    if (pkCol) {
      ctx.pkMap.set(m.name, {
        columnName: pkCol.name,
        modelName: m.name,
      });
      ctx.report.info(
        "identifier",
        m.name,
        declared
          ? `Primary identifier "${pkCol.name}" declared by the primary_key constraint.`
          : `Primary identifier "${pkCol.name}" detected from unique + not_null tests.`,
        pkCol.name,
      );
    } else if (referenceKey) {
      ctx.referenceKeyed.add(m.name);
      ctx.report.info(
        "identifier",
        m.name,
        `Key (${
          referenceKey.join(", ")
        }) is one foreign key: imported as a one-to-one reference, the entity identified by "${m.name}_id".`,
      );
    } else if (!key) {
      const candidates = candidateKeysOf(m);
      ctx.report.gap(
        "identifier",
        m.name,
        candidates.length > 1
          ? `${candidates.length} ${DBT_KEY_TEST} tests each name a possible key (${
            candidates.map((k) => `(${k.join(", ")})`).join(", ")
          }) and none is marked preferred. Cannot determine primary identifier.`
          : `No column with both unique and not_null tests found. Cannot determine primary identifier.`,
      );
    }

    // Report custom tests.
    for (const col of m.columns) {
      for (const test of col.tests) {
        if (test.type === "custom") {
          ctx.report.warning(
            "macro",
            m.name,
            `Custom test "${test.name}" on column "${col.name}" -- manual review needed to determine if this implies an ORM constraint.`,
            col.name,
          );
        }
      }
    }

    // Report model-level custom tests. A combination test is the key, a
    // foreign key's one-to-one, or a uniqueness `createUniqueness` reads,
    // and that phase names any it cannot read (dbt-alternate-uniqueness.spec.md);
    // any other custom test is reviewed here.
    for (const test of m.modelTests) {
      if (test.type === "custom" && combinationOf(test) === undefined) {
        ctx.report.warning(
          "macro",
          m.name,
          `Model-level custom test "${test.name}" -- manual review needed.`,
        );
      }
    }
  }
}
