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

import type { DbtForeignKey, DbtModel, DbtProjectDocument, DbtTest } from "../DbtSchemaTypes.js";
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
 * and nothing is added; where it pairs the columns with the key otherwise,
 * the constraint is still what is read and the disagreement is reported. Any other set of tests is left as it is: which columns
 * pair up would be a guess. So is one whose columns lie partly inside the
 * model's own composite key: the composite-key rule would set that foreign
 * key aside, and the per-column reading is the one the model had.
 *
 * A target is read folded before anything that references it, so whether
 * a referrer's tests fold does not depend on how the target spelled its
 * own references. Returns a new document; the input is not changed.
 */
export function foldTestedReferences(doc: DbtProjectDocument): {
  doc: DbtProjectDocument;
  folded: FoldedReference[];
  conflicts: FoldedReference[];
} {
  const folded: FoldedReference[] = [];
  const conflicts: FoldedReference[] = [];
  // A target is looked up as analyzeModels does, the first model of the
  // name; each model is cached by itself, so two of one name stay two.
  const byName = (name: string) => doc.models.find((m) => m.name === name);
  const done = new Map<DbtModel, DbtModel>();
  const visiting = new Set<DbtModel>();
  const foldOf = (m: DbtModel): DbtModel => {
    const cached = done.get(m);
    if (cached) return cached;
    // A reference cycle: the model as written, as before this step. Which
    // model of the cycle is reached first is the one read unfolded, so the
    // result follows the project's model order, which is deterministic.
    if (visiting.has(m)) return m;
    visiting.add(m);
    const out = foldModel(
      m,
      (to) => {
        const t = byName(to);
        return t ? foldOf(t) : undefined;
      },
      folded,
      conflicts,
    );
    visiting.delete(m);
    done.set(m, out);
    return out;
  };
  return { doc: { ...doc, models: doc.models.map(foldOf) }, folded, conflicts };
}

function foldModel(
  m: DbtModel,
  target: (name: string) => DbtModel | undefined,
  folded: FoldedReference[],
  conflicts: FoldedReference[],
): DbtModel {
  const tested = m.columns.flatMap((c) => {
    const t = findRelationshipTest(c);
    return t ? [{ column: c.name, to: t.to, field: t.field }] : [];
  });
  // The model's own composite key as analyzeModels reads it: none when one
  // unique, not_null column identifies it. Read as written, before the
  // fold, on purpose: the key choice reads foreign keys, so after the fold
  // a key that is exactly a folded reference's columns reads as that
  // reference's uniqueness instead, as it would had the project stated the
  // constraint. Deciding whether to fold by that later reading would make
  // the fold depend on itself.
  const own = compositeIdentifierOf(m);
  /** Each folded column, with the test on it that is removed. */
  const fold = new Map<string, { to: string; field: string; }>();
  /** Stated foreign keys whose pairing the tests supply (no `to_columns`). */
  const paired = new Map<DbtForeignKey, string[]>();
  const added: { columns: string[]; to: string; toColumns: string[]; }[] = [];
  for (const to of new Set(tested.map((t) => t.to))) {
    const tests = tested.filter((t) => t.to === to);
    const t = target(to);
    const key = t ? compositeIdentifierOf(t) : undefined;
    const fields = tests.map((x) => x.field);
    if (!key || new Set(fields).size !== fields.length || !sameColumns(fields, key)) continue;
    const columns = key.map((k) => tests.find((x) => x.field === k)!.column);
    const reference = { model: m.name, columns, to, key };
    if (own && columns.some((c) => own.includes(c)) && !columns.every((c) => own.includes(c))) {
      continue;
    }
    const stated = m.foreignKeys.find((fk) => fk.to === to && sameColumns(fk.columns, columns));
    if (stated && stated.toColumns.length === 0) {
      // A constraint that names no target columns states the reference but
      // not its pairing; the tests state the pairing, so they supply it.
      paired.set(stated, stated.columns.map((c) => key[columns.indexOf(c)]!));
    } else if (stated) {
      const samePairs = columns.every((c, i) =>
        stated.toColumns[stated.columns.indexOf(c)] === key[i]
      );
      // The constraint is the explicit statement, so it is read either way;
      // a pairing the tests contradict is reported, not resolved by guess.
      if (!samePairs) conflicts.push(reference);
    } else {
      added.push({ columns, to, toColumns: [...key] });
      folded.push(reference);
    }
    for (const [i, c] of columns.entries()) fold.set(c, { to, field: key[i]! });
  }
  if (fold.size === 0) return m;
  // Only the test that was folded goes: another relationships test on the
  // column, to the same target or another, states something else. Where
  // one follows the folded test it becomes the column's first and is read
  // as before this step would have read the column had it stood alone.
  const folds = (c: string, x: DbtTest) => {
    const f = fold.get(c);
    return f !== undefined && x.type === "relationships" && x.to === f.to && x.field === f.field;
  };
  return {
    ...m,
    columns: m.columns.map((c) =>
      fold.has(c.name) ? { ...c, tests: c.tests.filter((x) => !folds(c.name, x)) } : c
    ),
    foreignKeys: [
      ...m.foreignKeys.map((fk) => {
        const toColumns = paired.get(fk);
        return toColumns ? { ...fk, toColumns } : fk;
      }),
      ...added,
    ],
  } satisfies DbtModel;
}

/**
 * A model's identifier when it is a composite key, as `analyzeModels`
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
