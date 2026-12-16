/**
 * The order the DDL export creates tables in (barwise-cwg).
 *
 * Sample INSERTs are not reordered by it: they are written only for fact
 * tables, which reference entity tables that get no rows, so their order
 * has not mattered for any model in the examples.
 */

import type { ForeignKey, Table } from "@barwise/core/mapping";

/**
 * The order to create the tables in, so a foreign key names a table that
 * already exists. PostgreSQL and most engines check the referenced table at
 * CREATE time, and the schema lists tables in the order the mapper reached
 * them, so `sales_order` came before the `store` it references.
 *
 * Each step takes the first table, in the schema's order, whose references
 * all exist; ties keep that order, so a schema with no forward reference
 * renders as before. A cycle (an employee in a department that a manager,
 * also an employee, runs) has no such table: the first table left that lies
 * on a cycle is created anyway, and its references to tables not yet
 * created are `deferred`, written as `ALTER TABLE ... ADD FOREIGN KEY` once
 * every table exists. Breaking at a table on the cycle, not merely the
 * first one left, keeps a table that only waits on a cycle from losing its
 * keys to the ALTER block. A reference to the table itself, or to a table
 * the schema does not hold, never waits.
 */
export function creationOrder(
  tables: readonly Table[],
): { order: Table[]; deferred: ReadonlySet<ForeignKey>; } {
  const names = new Set(tables.map((t) => t.name));
  const created = new Set<string>();
  const remaining = [...tables];
  const order: Table[] = [];
  const deferred = new Set<ForeignKey>();
  const waitsOn = (t: Table, fk: ForeignKey) =>
    fk.referencedTable !== t.name && names.has(fk.referencedTable)
    && !created.has(fk.referencedTable);
  const byName = new Map(tables.map((t) => [t.name, t]));
  // Whether following t's waiting references leads back to t.
  const onCycle = (t: Table): boolean => {
    const seen = new Set<string>();
    const stack = [t];
    while (stack.length > 0) {
      const u = stack.pop()!;
      for (const fk of u.foreignKeys) {
        if (!waitsOn(u, fk)) continue;
        if (fk.referencedTable === t.name) return true;
        if (seen.has(fk.referencedTable)) continue;
        seen.add(fk.referencedTable);
        stack.push(byName.get(fk.referencedTable)!);
      }
    }
    return false;
  };
  while (remaining.length > 0) {
    let i = remaining.findIndex((t) => !t.foreignKeys.some((fk) => waitsOn(t, fk)));
    if (i === -1) {
      // Every remaining table waits on another, so following those waits
      // must come back round: some table lies on a cycle.
      i = remaining.findIndex(onCycle);
      for (const fk of remaining[i]!.foreignKeys) {
        if (waitsOn(remaining[i]!, fk)) deferred.add(fk);
      }
    }
    const [next] = remaining.splice(i, 1);
    order.push(next!);
    created.add(next!.name);
  }
  return { order, deferred };
}
