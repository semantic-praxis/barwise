// Model
export {
  type CardinalityConstraint,
  type Constraint,
  CONSTRAINT_TYPES,
  type ConstraintBase,
  type ConstraintModality,
  type DisjunctiveMandatoryConstraint,
  type EqualityConstraint,
  type ExclusionConstraint,
  type ExclusiveOrConstraint,
  type ExternalConstraint,
  type ExternalUniquenessConstraint,
  type FrequencyConstraint,
  type InternalConstraint,
  type InternalUniquenessConstraint,
  isCardinality,
  isDisjunctiveMandatory,
  isEquality,
  isExclusion,
  isExclusiveOr,
  isExternalConstraint,
  isExternalUniqueness,
  isFrequency,
  isInternalConstraint,
  isInternalUniqueness,
  isJoinEquality,
  isJoinExclusion,
  isJoinRing,
  isJoinSubset,
  isMandatoryRole,
  isOverSubtypes,
  isRing,
  isSubset,
  isValueComparison,
  isValueConstraint,
  type JoinEqualityConstraint,
  type JoinExclusionConstraint,
  type JoinOperand,
  type JoinRingConstraint,
  type JoinSubsetConstraint,
  type MandatoryRoleConstraint,
  objectTypeIdsOf,
  operandRoleIds,
  RING_TYPES,
  type RingConstraint,
  type RingType,
  roleIdsOf,
  type RoleOrSubtypeOperand,
  type RolePath,
  type RolePathStep,
  type SubsetConstraint,
  subtypeFactIdsOf,
  type ValueComparisonConstraint,
  type ValueComparisonOperator,
  type ValueConstraint,
  withoutSubtypeFacts,
} from "./model/Constraint.js";
export { constraintRef } from "./model/constraintRef.js";
export {
  ContextMapping,
  type ContextMappingConfig,
  type MappingPattern,
} from "./model/ContextMapping.js";
export { type Definition } from "./model/Definition.js";
export { type DiagramLayout, isScopedView } from "./model/DiagramLayout.js";
export {
  absorbedReferenceModes,
  containedRelations,
  pureObjectifyingEntityIds,
  type ViewMembership,
  viewMembership,
} from "./model/diagramView.js";
export { DomainModel, type DomainModelConfig } from "./model/DomainModel.js";
export { EntityMapping, type EntityMappingConfig } from "./model/EntityMapping.js";
export {
  type DerivationKind,
  type DerivationRule,
  type DerivationStorage,
  FactType,
  type FactTypeConfig,
} from "./model/FactType.js";
export {
  graphOf,
  type GraphResult,
  type ModelGraph,
  type ReferenceSource,
  type ResolvedConstraint,
  type ResolvedRole,
  type UnresolvedReference,
} from "./model/graph.js";
export {
  externalIdentifies,
  externallyIdentifiedEntity,
  type IdentifyingComponent,
  identifyingFactTypes,
  identifyingRoles,
  type IdentifyingUniqueness,
  type InternalIdentifyingUniqueness,
  isIdentified,
  isMandatoryAlone,
  isUniqueAlone,
  type PlacedFlags,
  placePreferredFlags,
  type PreferredIdentifierFailure,
  type PreferredIdentifierResolution,
  type PreferredIdentifiers,
  preferredIdentifiers,
  preferredIdentifyingBinary,
  resolvePreferredIdentifier,
  storePreferredFlags,
} from "./model/identification.js";
export { nameIdBase, suffixed } from "./model/idRules.js";
export { type Mintable, mintedName } from "./model/mint.js";
export { ModelElement } from "./model/ModelElement.js";
export { localName, ROLE_ID_PATTERN } from "./model/name.js";
export { aliasOf, type DomainRef, iriOf, namespaceOf, ownerContextOf } from "./model/namespace.js";
export {
  objectificationRef,
  ObjectifiedFactType,
  type ObjectifiedFactTypeConfig,
} from "./model/ObjectifiedFactType.js";
export {
  type CardinalityRange,
  CONCEPTUAL_DATA_TYPE_NAMES,
  type ConceptualDataTypeName,
  createObjectType,
  type DataTypeDef,
  dataTypeOf,
  type EntityType,
  isEntityType,
  isValueType,
  type ObjectType,
  type ObjectTypeBase,
  type ObjectTypeConfig,
  type ObjectTypeKind,
  referenceModeOf,
  type ValueConstraintDef,
  valueConstraintOf,
  type ValueRange,
  type ValueType,
} from "./model/ObjectType.js";
export {
  type ConstraintInView,
  DuplicateIdError,
  type IdKeyedKind,
  type IdKind,
  OrmModel,
  type OrmModelConfig,
} from "./model/OrmModel.js";
export {
  type ExportFormat,
  OrmProject,
  type OrmProjectConfig,
  type PreferredIdentifierStrategy,
  type ProjectSettings,
} from "./model/OrmProject.js";
export {
  type FactInstance,
  type FactInstanceConfig,
  Population,
  type PopulationConfig,
} from "./model/Population.js";
export { type ProductConfig, ProductDependency } from "./model/ProductDependency.js";
export {
  expandReading,
  type ReadingOrder,
  type ReadingPart,
  type SplitReading,
  splitReading,
  validateReadingTemplate,
} from "./model/ReadingOrder.js";
export { Role, type RoleConfig } from "./model/Role.js";
export { SemanticConflict, type SemanticConflictConfig } from "./model/SemanticConflict.js";
export { SubtypeFact, type SubtypeFactConfig, subtypeFactRef } from "./model/SubtypeFact.js";
export { assertNever } from "./util/assertNever.js";

// Serialization
export {
  ModelSplitError,
  parseSplitConfig,
  scaffoldProject,
  scaffoldSplitConfig,
  type SplitConfig,
  type SplitDomainFile,
  type SplitFile,
  splitFiles,
  type SplitMappingFile,
  splitModel,
  type SplitResult,
} from "./project/index.js";
export { countComments } from "./serialization/comments.js";
export { canonicalJson, derivedId } from "./serialization/derivedId.js";
export { type DiagramLayoutWrite, writeDiagramLayout } from "./serialization/diagramLayoutEdit.js";
export {
  CURRENT_MAPPING_FORMAT_VERSION,
  MappingDeserializationError,
  MappingSerializer,
} from "./serialization/MappingSerializer.js";
export {
  describeMigrationNote,
  DeserializationError,
  type MigrationNote,
  type MigrationResult,
  OrmYamlSerializer,
  readDocument20,
  SerializationError,
  unmergeableReason,
  writeDocument,
  writeDocument40,
} from "./serialization/OrmYamlSerializer.js";
export {
  assembleProject,
  type LoadedProject,
  type ProjectFile,
  projectFilePaths,
  type ProjectFiles,
  ProjectLoadError,
} from "./serialization/projectAssembly.js";
export {
  CURRENT_PROJECT_FORMAT_VERSION,
  ProjectDeserializationError,
  ProjectSerializer,
} from "./serialization/ProjectSerializer.js";
export { type ReplayedIds, replayIds, type ReplayOptions } from "./serialization/replay.js";
export {
  type SchemaError,
  type SchemaValidationResult,
  SchemaValidator,
} from "./serialization/SchemaValidator.js";
export { CURRENT_ORM_VERSION, type OrmVersionMigration } from "./serialization/schemaVersion.js";
export { type StoredId, storeIds, type StoreIdsResult } from "./serialization/storeIds.js";
export {
  type FlaggedSubtypeFact,
  subtypeConstraintsFromFlags,
  subtypeFlagsFromConstraints,
} from "./serialization/subtypeFlags.js";

// Validation
export {
  type EnforcementVerdict,
  evaluateConstraintEnforcement,
} from "./validation/constraintEnforcement.js";
export { type Diagnostic, type DiagnosticSeverity } from "./validation/Diagnostic.js";
export {
  makeReporter,
  RULE_IDS,
  type RuleDescriptor,
  ruleDescriptor,
  type RuleId,
} from "./validation/ruleId.js";
export { completenessWarnings } from "./validation/rules/completenessWarnings.js";
export { constraintConsistencyRules } from "./validation/rules/constraintConsistency.js";
export { populationValidationRules } from "./validation/rules/populationValidation.js";
export { projectRules, type ProjectValidationRule } from "./validation/rules/projectRules.js";
export { structuralRules } from "./validation/rules/structural.js";
export { ValidationEngine } from "./validation/ValidationEngine.js";
export { type ValidationRule } from "./validation/ValidationRule.js";

// Import format interface (standard format connectors live in
// @barwise/formats; the dbt connector in @barwise/dbt)
export { claimValueTypeName, type ValueTypeClaim } from "./import/claimValueType.js";
export type { ImportFormat, ImportOptions, ImportResult } from "./import/types.js";

// Export format types
export type {
  ConstraintSpec,
  ExportFormatAdapter,
  ExportOptions,
  ExportResult,
} from "./export/types.js";

// Unified format system (registry only; descriptors register from
// outside core via @barwise/formats, @barwise/dbt, @barwise/code-analysis)
export {
  clearFormats,
  formatRegistry,
  FormatRegistryError,
  getExporter,
  getFormat,
  getImporter,
  listExporters,
  listFormats,
  listImporters,
  registerFormat,
  surrogateKeyFormats,
  surrogateKeysRefusal,
} from "./format/registry.js";
export type { FormatDescriptor } from "./format/types.js";
