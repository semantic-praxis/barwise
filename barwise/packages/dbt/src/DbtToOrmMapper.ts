/**
 * dbt-to-ORM mapper.
 *
 * Maps a DbtProjectDocument into an OrmModel, inferring ORM 2 concepts
 * from dbt schema YAML structure:
 *
 *   - Models with a unique+not_null column become entity types
 *   - Non-FK columns become value types with binary fact types
 *   - Columns with relationship tests become entity-to-entity fact types,
 *     and so does each model-level foreign_key constraint over several
 *     columns, one fact type however many columns it has
 *   - not_null tests become mandatory constraints
 *   - unique tests become internal uniqueness constraints
 *   - accepted_values tests become value constraints
 *   - Descriptions are used when present; inferred from naming when absent
 *   - Recognizable custom tests (expression_is_true) noted in report
 *
 * Mapping proceeds in phases to respect OrmModel dependency ordering:
 *   Phase 1: Identify entity types from models
 *   Phase 1b: Give each entity a typed identifier value type and the
 *             preferred identifying binary a reference mode abbreviates
 *   Phase 2: Create value types for non-key, non-FK columns
 *   Phase 3: Create fact types with roles and constraints
 *   Phase 4: Report columns the relational mapping will rename
 */

import type { OrmModel } from "@barwise/core";
import type { DbtImportReport } from "./DbtImportReport.js";
import { analyzeModels } from "./dbtMapping/analyze.js";
import { analyzeComposites, createCompositeFactTypes } from "./dbtMapping/compositeKeys.js";
import { createContext } from "./dbtMapping/context.js";
import { createEntityTypes } from "./dbtMapping/entityTypes.js";
import { reportColumnRenames } from "./dbtMapping/exportedColumns.js";
import { createFactTypes } from "./dbtMapping/factTypes.js";
import { createIdentifierTypes } from "./dbtMapping/identifierTypes.js";
import { indexSourceDataTypes } from "./dbtMapping/sourceTypes.js";
import { foldTestedReferences } from "./dbtMapping/testedReferences.js";
import { createUniqueness } from "./dbtMapping/uniqueness.js";
import { createValueTypes } from "./dbtMapping/valueTypes.js";
import type { DbtProjectDocument } from "./DbtSchemaTypes.js";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Error thrown when dbt-to-ORM mapping fails.
 */
export class DbtMappingError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DbtMappingError";
  }
}

/**
 * Result of mapping a DbtProjectDocument to an OrmModel.
 */
export interface DbtMapResult {
  readonly model: OrmModel;
  readonly report: DbtImportReport;
}

/**
 * Map a parsed dbt project document into an OrmModel with a gap report.
 */
export function mapDbtToOrm(doc: DbtProjectDocument): DbtMapResult {
  const { doc: read, folded, conflicts } = foldTestedReferences(doc);
  const ctx = createContext(read);
  for (const f of folded) {
    ctx.report.info(
      "relationship",
      f.model,
      `Columns (${f.columns.join(", ")}) together name the key (${
        f.key.join(", ")
      }) of model "${f.to}": read as one foreign key over those columns.`,
      f.columns[0],
    );
  }
  for (const f of conflicts) {
    ctx.report.warning(
      "relationship",
      f.model,
      `Columns (${f.columns.join(", ")}) have relationships tests that pair them with the key (${
        f.key.join(", ")
      }) of model "${f.to}" otherwise than the foreign_key constraint over them does; the constraint is read.`,
      f.columns[0],
    );
  }
  indexSourceDataTypes(ctx);
  analyzeModels(ctx);
  analyzeComposites(ctx);
  createEntityTypes(ctx);
  // Composite roles claim their value types before identifiers and
  // ordinary columns, as the DDL importer does, so a name both want goes
  // to the same column in either format (PR #621 review).
  createCompositeFactTypes(ctx);
  createIdentifierTypes(ctx);
  createValueTypes(ctx);
  createFactTypes(ctx);
  createUniqueness(ctx);
  reportColumnRenames(ctx);
  return { model: ctx.model, report: ctx.report.build() };
}
