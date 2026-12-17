// Diff and merge.
export {
  type ChangeDescription,
  type ChangeKind,
  describeChange,
  type RoleSummary,
} from "./changeDescription.js";
export { sameConstraint } from "./constraintKey.js";
export {
  type BreakingLevel,
  type ConstraintDelta,
  type DeclaredRename,
  type DefinitionDelta,
  type DeltaJson,
  type DeltaKind,
  deltaLabel,
  deltaToJson,
  diffModels,
  type DiffOptions,
  ELEMENT_MATCHINGS,
  ELEMENT_TYPES,
  elementLabel,
  type ElementMatching,
  elementName,
  type ElementRef,
  type ElementType,
  type FactTypeDelta,
  type ModelDelta,
  type ModelDiffResult,
  type NamedElementType,
  type ObjectifiedFactTypeDelta,
  type ObjectTypeDelta,
  type PairedBy,
  pairingNote,
  type PopulationDelta,
  type RenamePairing,
  renamePairing,
  type SubtypeFactDelta,
  type SynonymCandidate,
} from "./ModelDiff.js";
export {
  getStructuralErrors,
  MERGE_DIFF_OPTIONS,
  mergeAndValidate,
  type MergeInput,
  mergeModels,
  type MergeValidationResult,
} from "./ModelMerge.js";
export { reviewOrder } from "./reviewOrder.js";
