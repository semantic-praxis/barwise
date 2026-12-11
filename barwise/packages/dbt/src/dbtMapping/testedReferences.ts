/**
 * Relationships tests that together state one reference to a composite key
 * (barwise-tjg).
 *
 * dbt states a reference column by column, so a reference to a model keyed
 * by a combination of columns is written either as a model-level
 * `foreign_key` constraint or, the older way, as one `relationships` test
 * per column. Read test by test, the second is several references, none to
 * the target's identifier. This step rewrites it into the first before
 * anything else reads the project, so every later phase (key choice,
 * reference uniqueness, the composite-key rule) sees one foreign key, as
 * it would had the project stated the constraint. Doing it in each phase
 * instead would mean each one learning a second spelling of a foreign key,
 * and the first review of this change found a phase that had not.
 */

import type { DbtModel, DbtProjectDocument } from "../DbtSchemaTypes.js";
import { compositeKeyOf, declaredKeyOf, sameColumns } from "./compositeKeys.js";
import { findRelationshipTest, hasTest } from "./constraints.js";

/** A set of tests read as one foreign key, for the import report. */
export interface FoldedReference {
  readonly model: string;
  readonly columns: readonly string[];
  readonly to: string;
  readonly key: readonly string[];
}

/**
 * The project with each model's tests that name, on one target, exactly
 * that target's composite key (each key column once) replaced by one
 * foreign key over their columns in key order, and those columns'
 * relationships tests removed. Where a `foreign_key` constraint already
 * states that reference, the tests only restate it, so they are removed
 * and nothing is added. Any other set of tests is left as it is: which
 * columns pair up would be a guess. Returns a new document; the input is
 * not changed.
 */
export function foldTestedReferences(
  doc: DbtProjectDocument,
): { doc: DbtProjectDocument; folded: FoldedReference[]; } {
  const folded: FoldedReference[] = [];
  const models = doc.models.map((m) => {
    const tested = m.columns.flatMap((c) => {
      const t = findRelationshipTest(c);
      return t ? [{ column: c.name, to: t.to, field: t.field }] : [];
    });
    const fold = new Set<string>();
    const added: { columns: string[]; to: string; toColumns: string[]; }[] = [];
    for (const to of new Set(tested.map((t) => t.to))) {
      const tests = tested.filter((t) => t.to === to);
      const target = doc.models.find((t) => t.name === to);
      const key = target ? compositeIdentifierOf(target) : undefined;
      const fields = tests.map((t) => t.field);
      if (!key || new Set(fields).size !== fields.length || !sameColumns(fields, key)) continue;
      const columns = key.map((k) => tests.find((t) => t.field === k)!.column);
      for (const c of columns) fold.add(c);
      const stated = m.foreignKeys.some((fk) => fk.to === to && sameColumns(fk.columns, columns));
      if (stated) continue;
      added.push({ columns, to, toColumns: [...key] });
      folded.push({ model: m.name, columns, to, key });
    }
    if (fold.size === 0) return m;
    return {
      ...m,
      columns: m.columns.map((c) =>
        fold.has(c.name) ? { ...c, tests: c.tests.filter((t) => t.type !== "relationships") } : c
      ),
      foreignKeys: [...m.foreignKeys, ...added],
    } satisfies DbtModel;
  });
  return { doc: { ...doc, models }, folded };
}

/**
 * The target's identifier when it is a composite key, as `analyzeModels`
 * chooses one. `compositeKeyOf` already defers to a declared key; what it
 * does not see is the column both unique and not_null that identifies an
 * undeclared model first, and a model so identified has no composite key,
 * so tests to an alternate combination of its columns are not taken for a
 * reference to its identifier.
 */
function compositeIdentifierOf(m: DbtModel): readonly string[] | undefined {
  const byOneColumn = !declaredKeyOf(m)
    && m.columns.some((c) => hasTest(c, "unique") && hasTest(c, "not_null"));
  return byOneColumn ? undefined : compositeKeyOf(m);
}
