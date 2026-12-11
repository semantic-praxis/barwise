/**
 * Format-agnostic annotation collector for ORM model exports.
 *
 * Analyzes an ORM model and its relational schema to produce
 * `ExportAnnotation[]` describing structural gaps and informational
 * notes. This collection is reused by all export annotators (dbt,
 * DDL, OpenAPI, Avro, diagram, verbalization) so they share identical
 * gap detection logic.
 *
 * Extracted from `DbtExportAnnotator.collectAnnotations()`, which now
 * lives in `@barwise/dbt` and calls this. Its messages
 * name no export format: the collector is shared by five surfaces, and a
 * DDL reader told to "edit the dbt YAML" was reading one format's remedy
 * in another's output. A format that has a remedy of its own appends it
 * when it renders (dbt's `DbtExportAnnotator`; dbt-key-type-fidelity.spec.md,
 * WS3).
 */

import { valueRoleOf } from "../mapping/constraintRouting.js";
import type { Column, RelationalSchema, Table } from "../mapping/RelationalSchema.js";
import { isValueConstraint, type ValueConstraint } from "../model/Constraint.js";
import type { FactType } from "../model/FactType.js";
import { isValueType, type ValueConstraintDef, type ValueType } from "../model/ObjectType.js";
import type { OrmModel } from "../model/OrmModel.js";
import type { Role } from "../model/Role.js";
import { valueDomainPredicate } from "../model/valueDomain.js";
import { truncate } from "./helpers.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * A single annotation describing a structural gap or informational
 * note about a table or column in the relational schema.
 */
export interface ExportAnnotation {
  /** Which table this annotation is for. */
  readonly tableName: string;
  /** Which column, if column-level (undefined = table-level). */
  readonly columnName?: string;
  /** Severity: "todo" produces `# TODO(barwise):`, "note" produces `# NOTE(barwise):`. */
  readonly severity: "todo" | "note";
  /** Annotation category. */
  readonly category: string;
  /** Human-readable message. */
  readonly message: string;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Collect annotations by analyzing an ORM model and its relational
 * schema for structural gaps.
 *
 * Returns an array of annotations that downstream format-specific
 * annotators can inject into their output using format-appropriate
 * mechanisms (SQL comments, YAML comments, extension fields, etc.).
 */
export function collectExportAnnotations(
  model: OrmModel,
  schema: RelationalSchema,
): ExportAnnotation[] {
  const annotations: ExportAnnotation[] = [];

  // Build lookup maps from ORM model.
  const entityById = new Map(
    model.objectTypes.filter((ot) => ot.kind === "entity").map((e) => [e.id, e]),
  );
  // `isValueType` rather than a `kind` comparison so the map is typed
  // `Map<string, ValueType>`: everything downstream reads `dataType` and
  // `valueConstraint` off it, and those live on the variant.
  const valueById = new Map(
    model.objectTypes.filter(isValueType).map((v) => [v.id, v]),
  );

  const tableByName = new Map(schema.tables.map((t) => [t.name, t]));

  for (const table of schema.tables) {
    const entity = entityById.get(table.sourceElementId);

    // --- Table-level annotations ---

    // Missing model description.
    if (entity) {
      if (entity.definition) {
        annotations.push({
          tableName: table.name,
          severity: "note",
          category: "description",
          message: `Definition available from ORM model: "${truncate(entity.definition, 80)}"`,
        });
      } else {
        annotations.push({
          tableName: table.name,
          severity: "todo",
          category: "description",
          message: "No model description. Add a definition to the entity type.",
        });
      }
    }

    // Composite PK note.
    if (table.primaryKey.columnNames.length > 1) {
      annotations.push({
        tableName: table.name,
        severity: "note",
        category: "constraint",
        message: `Composite primary key (${
          table.primaryKey.columnNames.join(", ")
        }): unique as a combination.`,
      });
    }

    // --- Column-level annotations ---

    for (const col of table.columns) {
      // A generated key has no value type to describe it or declare its
      // type; it says what it hashes (surrogate-key-export.spec.md).
      if (col.generatedFrom) {
        annotations.push({
          tableName: table.name,
          columnName: col.name,
          severity: "note",
          category: "generated_key",
          message: `Generated key: a hash of (${col.generatedFrom.join(", ")}).`,
        });
        continue;
      }

      // Find the value type that sourced this column (via role traceability).
      const valueRole = col.sourceRoleId
        ? findValueRoleFor(col.sourceRoleId, model, valueById)
        : undefined;
      const sourceValueType = valueRole?.valueType;

      // Missing column description: only when the value type the column
      // comes from has no definition. It used to fire on every column,
      // described or not.
      const describedBy = sourceValueType
        ?? referencedKeyValueType(table, col, tableByName, model, valueById);
      if (!describedBy?.definition) {
        annotations.push({
          tableName: table.name,
          columnName: col.name,
          severity: "todo",
          category: "description",
          message: "No column description. Add a definition to the value type.",
        });
      }

      // Undeclared data type: only when the mapper actually used a
      // fallback. Comparing the SQL string to "TEXT" flagged a declared
      // text column and missed a defaulted INTEGER or UUID key.
      if (col.dataTypeDefaulted) {
        annotations.push({
          tableName: table.name,
          columnName: col.name,
          severity: "todo",
          category: "data_type",
          // A strategy-typed key is still undeclared (the owner kept the TODO,
          // 2026-09-26); the message only says where the type came from.
          message: `Data type was not declared; exported as ${col.dataType}${
            col.defaultedByStrategy ? " by the project's identifier strategy" : ""
          }. Add a data type to the value type.`,
        });
      }

      // Value constraint available for accepted_values test.
      const domain = valueRole === undefined ? undefined : valueDomainOf(valueRole, model);
      if (domain) {
        const vals = domain.values;
        annotations.push({
          tableName: table.name,
          columnName: col.name,
          severity: "note",
          category: "accepted_values",
          message: `Value constraint available: [${
            vals.map((v) => `'${v}'`).join(", ")
          }]. Consider adding an accepted_values test.`,
        });
      }
    }
  }

  return annotations;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The value type behind the key column a foreign-key column references.
 *
 * A foreign-key column carries the relationship's role, not a value
 * type, so it has no description of its own; what describes it is the
 * identifier it copies -- `orders.customer_id` is described by the value
 * type behind `customers.customer_id`.
 *
 * The referenced key column can itself be a copy: an objectified entity's
 * key is made of foreign keys to the entities it relates, and a subtype's
 * key references its supertype's. So the lineage is followed hop by hop
 * until a column traces to a value type (PR #567 review), and a column
 * already visited ends the walk, since a foreign-key cycle has no value
 * type at the end of it.
 */
function referencedKeyValueType(
  table: Table,
  col: Column,
  tableByName: ReadonlyMap<string, Table>,
  model: OrmModel,
  valueById: Map<string, ValueType>,
  visited: Set<string> = new Set(),
): ValueType | undefined {
  const here = `${table.name}.${col.name}`;
  if (visited.has(here)) return undefined;
  visited.add(here);

  for (const fk of table.foreignKeys) {
    const i = fk.columnNames.indexOf(col.name);
    if (i === -1) continue;
    const keyTable = tableByName.get(fk.referencedTable);
    const keyCol = keyTable?.columns.find((c) => c.name === fk.referencedColumns[i]);
    if (!keyTable || !keyCol) return undefined;
    const direct = keyCol.sourceRoleId
      ? findValueTypeForRole(keyCol.sourceRoleId, model, valueById)
      : undefined;
    return direct
      ?? referencedKeyValueType(keyTable, keyCol, tableByName, model, valueById, visited);
  }
  return undefined;
}

/**
 * Given a role ID from a relational column's sourceRoleId, find the
 * value type in the same fact type. On an entity table the sourceRoleId
 * points to the entity's role and the value type plays the *other* role.
 * An n-ary fact type's value column carries the value's own role, since
 * barwise-kgh gave those roles columns; searching the other roles there
 * found a DIFFERENT value type, and annotated `appointment_date` with the
 * time slots' value constraint.
 */
function findValueTypeForRole(
  roleId: string,
  model: OrmModel,
  valueById: Map<string, ValueType>,
): ValueType | undefined {
  return findValueRoleFor(roleId, model, valueById)?.valueType;
}

/** A value type, the role it plays, and the fact type the role is in. */
interface ValueRole {
  readonly valueType: ValueType;
  readonly role: Role;
  readonly factType: FactType;
}

/** As `findValueTypeForRole`, with the value type's own role and fact type. */
function findValueRoleFor(
  roleId: string,
  model: OrmModel,
  valueById: Map<string, ValueType>,
): ValueRole | undefined {
  for (const ft of model.factTypes) {
    const matchIdx = ft.roles.findIndex((r) => r.id === roleId);
    if (matchIdx === -1) continue;

    const matched = ft.roles[matchIdx]!;
    const own = valueById.get(matched.playerId);
    if (own) return { valueType: own, role: matched, factType: ft };

    // The matched role is the entity's role. Look for a value type
    // among the other roles in this fact type.
    for (let i = 0; i < ft.roles.length; i++) {
      if (i === matchIdx) continue;
      const role = ft.roles[i]!;
      const vt = valueById.get(role.playerId);
      if (vt) return { valueType: vt, role, factType: ft };
    }
  }
  return undefined;
}

/**
 * The values a column's value role admits: a value constraint declared on
 * the role, one on its value type, or, when both are, the enumerated
 * values of each that the other admits. Both placements are legal ORM
 * and, for a binary, mean the same thing; reading only the value type's
 * dropped the role's without a word (barwise-1009). The DDL routing
 * already reads both, as two CHECKs a row must pass together
 * (`routeConstraints`), so the values both admit are what a column can
 * hold. Each side's enumeration is filtered by the other's whole domain,
 * ranges included, so a range on one side keeps the other's values in
 * it rather than emptying the list. A constraint with no role is read as
 * the routing reads it: on the binary's value role (`valueRoleOf`).
 * The result's ranges are left out: the note lists values only
 * (barwise-jf1).
 */
function valueDomainOf(
  { valueType, role, factType }: ValueRole,
  model: OrmModel,
): ValueConstraintDef | undefined {
  const onRole = factType.internalConstraints.find(
    (c): c is ValueConstraint =>
      isValueConstraint(c) && (c.roleId ?? valueRoleOf(factType, model)) === role.id,
  );
  const onType = valueType.valueConstraint;
  if (onRole === undefined) return onType;
  if (onType === undefined) return onRole;
  const admittedByType = valueDomainPredicate(onType);
  const admittedByRole = valueDomainPredicate(onRole);
  const values = [
    ...onRole.values.filter(admittedByType),
    ...onType.values.filter(admittedByRole),
  ];
  return { values: [...new Set(values)] };
}
