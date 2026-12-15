/**
 * Writes an OrmModel into a NormaDocument (intermediate representation).
 *
 * This is the inverse of NormaToOrmMapper: where the mapper resolves a
 * parsed NORMA document into model objects, the writer reconstructs the
 * NORMA document from the model. It is a pure function -- no I/O, no clock,
 * no randomness, no fresh UUIDs. NORMA element ids are derived
 * deterministically from the model's own ids ("_<model-uuid>"), so export
 * is a pure function of the model and the round-trip is id-stable.
 *
 * The writer covers the full representable conceptual subset:
 * entity/value types, reference-scheme re-expansion, fact types with all
 * reading orders, internal/external uniqueness (+ preferred identifier),
 * mandatory and disjunctive mandatory, exclusion/exclusive-or,
 * subset/equality, ring (all seven), single-role frequency, enumerated
 * value constraints, subtypes (with exclusive/exhaustive), objectification,
 * and conceptual data types (inverse of the importer's type normalization).
 *
 * We do not embed or redistribute any NORMA source code or XSD schemas.
 * These mappings are derived from publicly documented format information.
 */
import {
  absorbedReferenceModes,
  type CardinalityConstraint,
  type ConceptualDataTypeName,
  type Constraint,
  type ConstraintInView,
  constraintRef,
  type DiagramLayout,
  type FactType,
  isOverSubtypes,
  type JoinOperand,
  objectificationRef,
  type ObjectType,
  type OrmModel,
  type PreferredIdentifiers,
  preferredIdentifiers,
  pureObjectifyingEntityIds,
  type Role,
  type RoleOrSubtypeOperand,
  subtypeFactIdsOf,
  subtypeFactRef,
  type ValueComparisonOperator,
  type ValueRange,
  type ValueType,
  viewMembership,
} from "@barwise/core";
import { asNormaId, cardinalityId, derivedNormaId, type NormaId, toNormaId } from "./normaId.js";
import type {
  NormaCardinality,
  NormaConstraint,
  NormaDataType,
  NormaDerivationRule,
  NormaDiagram,
  NormaDocument,
  NormaEntityType,
  NormaFactType,
  NormaJoinPath,
  NormaObjectifiedType,
  NormaPathedRole,
  NormaReadingOrder,
  NormaRingType,
  NormaRole,
  NormaShape,
  NormaSubtypeFact,
  NormaValueComparisonOperator,
  NormaValueConstraintInline,
  NormaValueType,
} from "./NormaXmlTypes.js";
import { buildPopulationGraph, type PopulationGraph } from "./populationGraph.js";

/**
 * Write an OrmModel into a NormaDocument. Pure: same model, same document.
 */
export function writeOrmToNorma(model: OrmModel): NormaDocument {
  // Fact types that are objectified are emitted as ObjectifiedType (with a
  // nested predicate) rather than EntityType; collect the objectified
  // object-type ids so the entity loop can skip them.
  const objectifiedObjectTypeIds = new Set<string>();
  const objectifiedByObjectType = new Map<string, string>(); // objectTypeId -> factTypeId
  // objectTypeId -> the link's own id, written on NestedPredicate.
  const objectificationIdByObjectType = new Map<string, string>();
  for (const oft of model.objectifiedFactTypes) {
    objectifiedObjectTypeIds.add(oft.objectTypeId);
    objectifiedByObjectType.set(oft.objectTypeId, oft.factTypeId);
    objectificationIdByObjectType.set(oft.objectTypeId, objectificationRef(oft));
  }

  // Index roles played by each object type (across all fact types) so each
  // object element can list its PlayedRoles.
  const playedRoles = collectPlayedRoles(model);

  // Sample populations: the NORMA instance graph, including any
  // reference-scheme expansions synthesized for populated entities.
  const identifiers = preferredIdentifiers(model);
  const popGraph = buildPopulationGraph(model, identifiers);

  const entityTypes: NormaEntityType[] = [];
  const valueTypes: NormaValueType[] = [];
  const objectifiedTypes: NormaObjectifiedType[] = [];

  // Map a uniqueness constraint to the entity it preferentially identifies,
  // so the entity can carry a PreferredIdentifier link.
  const preferredIdByEntity = collectPreferredIdentifiers(identifiers);
  // Each uniqueness written IsPreferred is the one an entity's
  // PreferredIdentifier names, so the two cannot disagree.
  const preferred = new Set(identifiers.byConstraint.keys());

  for (const ot of model.objectTypes) {
    const refs = playedRoles.get(ot.id) ?? [];
    if (ot.kind === "value") {
      const vt = writeValueType(ot, refs);
      const instances = popGraph.valueInstancesByOwner.get(toNormaId(ot.id));
      valueTypes.push(instances ? { ...vt, instances } : vt);
      continue;
    }
    // entity
    if (objectifiedObjectTypeIds.has(ot.id)) {
      const factTypeId = objectifiedByObjectType.get(ot.id)!;
      objectifiedTypes.push({
        id: toNormaId(ot.id),
        name: ot.name,
        nestedFactTypeRef: toNormaId(factTypeId),
        nestedPredicateId: toNormaId(objectificationIdByObjectType.get(ot.id)!),
        referenceMode: ot.referenceMode,
        preferredIdentifier: preferredIdByEntity.get(ot.id),
        playedRoleRefs: refs,
        definition: ot.definition,
        note: ot.note,
        cardinality: writeCardinality(ot),
      });
    } else {
      const extraRefs = popGraph.extraPlayedRolesByOwner.get(ot.id) ?? [];
      const instances = popGraph.entityInstancesByOwner.get(toNormaId(ot.id));
      entityTypes.push({
        id: toNormaId(ot.id),
        name: ot.name,
        referenceMode: ot.referenceMode,
        preferredIdentifier: preferredIdByEntity.get(ot.id)
          ?? popGraph.syntheticPreferredIdByEntity.get(toNormaId(ot.id)),
        playedRoleRefs: [...refs, ...extraRefs],
        definition: ot.definition,
        note: ot.note,
        independent: ot.independent,
        cardinality: writeCardinality(ot),
        ...(instances ? { instances } : {}),
      });
    }
  }

  // Fact types, readings, and the constraints collected from every fact type.
  const factTypes: NormaFactType[] = [];
  const constraints: NormaConstraint[] = [];
  const seenConstraintIds = new Set<string>();

  for (const ft of model.factTypes) {
    const { norma } = writeFactType(model, ft, constraints, seenConstraintIds, popGraph, preferred);
    factTypes.push(norma);
  }
  // Constraints across fact types are top-level only, written once each
  // after every fact type's own, whichever fact type a 2.0 file nested
  // them under (orm-format-3, Open decision 9).
  for (const c of model.constraints) {
    // A constraint over subtypes is written with the subtype facts, over
    // their supertype meta-roles (`writeSubtypeFacts`).
    if (isOverSubtypes(c)) continue;
    writeTopLevel(
      c,
      toNormaId(constraintId(c)),
      constraints,
      seenConstraintIds,
      preferred,
    );
  }

  // Synthesized reference-scheme expansions for populated entities: the
  // injected value type (text-typed), the identifying fact (with its
  // role-instance declarations), and its constraints.
  for (const vt of popGraph.extraValueTypes) {
    const instances = popGraph.valueInstancesByOwner.get(vt.id);
    valueTypes.push({
      ...vt,
      dataTypeRef: dataTypeIdFor("text"),
      ...(instances ? { instances } : {}),
    });
  }
  for (const nf of popGraph.extraFactTypes) {
    factTypes.push({
      ...nf,
      roles: nf.roles.map((r) => {
        const decls = popGraph.roleDeclsByRole.get(r.id);
        return decls ? { ...r, roleInstances: decls } : r;
      }),
    });
  }
  for (const c of popGraph.extraConstraints) {
    if (!seenConstraintIds.has(c.id)) {
      seenConstraintIds.add(c.id);
      constraints.push(c);
    }
  }

  // Subtype facts (+ exclusion / disjunctive-mandatory for exclusive /
  // exhaustive partitions over the supertype meta-roles).
  const subtypeFacts: NormaSubtypeFact[] = [];
  writeSubtypeFacts(model, subtypeFacts, constraints);

  // Data type definitions referenced by value types.
  const dataTypes = collectDataTypes(valueTypes);

  return {
    modelId: toNormaId(modelIdFor(model)),
    modelName: model.name,
    entityTypes,
    valueTypes,
    objectifiedTypes,
    factTypes,
    subtypeFacts,
    constraints,
    ...(model.note !== undefined ? { modelNote: model.note } : {}),
    dataTypes,
    diagrams: writeDiagrams(model),
  };
}

/** Stable model id token derived from the model name (NORMA needs an id). */
function modelIdFor(model: OrmModel): string {
  // The mapper does not read the model id back, so any stable token works.
  // Derive it deterministically from the (slugified) model name.
  const slug = model.name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `model_${slug || "model"}`;
}

// ---------------------------------------------------------------------------
// Object types
// ---------------------------------------------------------------------------

/** Build a map from object-type id to the NORMA-style ids of roles it plays. */
function collectPlayedRoles(model: OrmModel): Map<string, NormaId[]> {
  const result = new Map<string, NormaId[]>();
  for (const ft of model.factTypes) {
    for (const role of ft.roles) {
      const list = result.get(role.playerId) ?? [];
      list.push(toNormaId(role.id));
      result.set(role.playerId, list);
    }
  }
  return result;
}

/**
 * Map each entity (or objectified entity) id to the NORMA id of the
 * uniqueness constraint that is its preferred identifier, if any: core's
 * `preferredIdentifiers`, the one rule every reader uses (orm-format-3
 * WS4a), which is NORMA's own reading of a reference scheme.
 */
function collectPreferredIdentifiers(
  identifiers: PreferredIdentifiers,
): Map<string, string> {
  const ids = new Map<string, string>();
  for (const [entityId, at] of identifiers.byEntity) {
    ids.set(entityId, toNormaId(constraintId(at.constraint)));
  }
  return ids;
}

// `ValueType`, not `ObjectType`: the one call site is inside a
// `kind === "value"` branch, so the narrower parameter costs nothing and
// lets the body read `dataType`, `valueConstraint` and `defaultValue`
// without asking whether they exist.
function writeValueType(ot: ValueType, playedRoleRefs: NormaId[]): NormaValueType {
  const dt = ot.dataType;
  const valueConstraint = toInlineValueConstraint(ot.valueConstraint);
  return {
    id: toNormaId(ot.id),
    name: ot.name,
    playedRoleRefs,
    definition: ot.definition,
    note: ot.note,
    valueConstraint,
    dataTypeRef: dt ? dataTypeIdFor(dt.name) : undefined,
    ...(ot.defaultValue !== undefined ? { defaultValue: ot.defaultValue } : {}),
    dataTypeLength: dt?.length,
    dataTypeScale: dt?.scale,
    independent: ot.independent,
    cardinality: writeCardinality(ot),
  };
}

function toInlineValueConstraint(
  vc: { readonly values: readonly string[]; readonly ranges?: readonly ValueRange[]; } | undefined,
): NormaValueConstraintInline | undefined {
  if (!vc) return undefined;
  if (vc.values.length === 0 && (vc.ranges?.length ?? 0) === 0) return undefined;
  return vc.ranges && vc.ranges.length > 0
    ? { values: [...vc.values], ranges: vc.ranges.map((r) => ({ ...r })) }
    : { values: [...vc.values] };
}

// ---------------------------------------------------------------------------
// Fact types
// ---------------------------------------------------------------------------

function writeFactType(
  model: OrmModel,
  ft: FactType,
  constraints: NormaConstraint[],
  seen: Set<string>,
  popGraph: PopulationGraph,
  preferred: ReadonlySet<string>,
): { norma: NormaFactType; internalRefs: string[]; } {
  const roles: NormaRole[] = ft.roles.map((role) => writeRole(model, ft, role, popGraph, seen));
  const factInstances = popGraph.factInstancesByFact.get(toNormaId(ft.id));
  const readingOrders: NormaReadingOrder[] = ft.readings.map((reading, i) => ({
    id: derivedNormaId(toNormaId(ft.id), `_ro${i}`),
    readings: [{ id: derivedNormaId(toNormaId(ft.id), `_rd${i}`), data: reading.template }],
    roleSequence: ft.roles.map((r) => toNormaId(r.id)),
  }));

  const internalRefs: NormaId[] = [];
  for (const c of ft.internalConstraints) {
    // Carried on the role (writeRole), which writes it under its own id;
    // never a top-level constraint, so it has no place in this loop.
    if (c.type === "cardinality") continue;
    const written = writeTopLevel(
      c,
      toNormaId(constraintId(c)),
      constraints,
      seen,
      preferred,
    );
    // Internal (single-fact) constraints are referenced from the fact's
    // InternalConstraints; the rest of its kinds are top-level only.
    if (written !== undefined && listedInInternalConstraints(c)) {
      internalRefs.push(written);
    }
  }

  return {
    norma: {
      id: toNormaId(ft.id),
      name: ft.name,
      roles,
      readingOrders,
      internalConstraintRefs: internalRefs,
      definition: ft.definition,
      note: ft.note,
      derivationRule: writeDerivationRule(ft),
      ...(factInstances ? { instances: factInstances } : {}),
    },
    internalRefs,
  };
}

/**
 * Append `c` to the document's top-level constraints under `ownId`, and
 * return the id written (for an exclusive-or, its exclusion half's), or
 * undefined when nothing was: an unwritable kind, or a repeated id, which
 * is dropped whole so no InternalConstraints entry may name it a second
 * time either.
 */
function writeTopLevel(
  c: Constraint,
  ownId: NormaId,
  constraints: NormaConstraint[],
  seen: Set<string>,
  preferred: ReadonlySet<string>,
): NormaId | undefined {
  if (c.type === "exclusive_or") {
    // NORMA has no single xor element: the native encoding is an
    // exclusion + disjunctive mandatory pair joined by mutual coupler
    // refs. Both halves are multi-fact, so neither is internal.
    const mandatoryId = derivedNormaId(ownId, "_xormand");
    // Either half's id already written makes this a repeat, dropped whole.
    if (seen.has(ownId) || seen.has(mandatoryId)) return undefined;
    seen.add(ownId);
    seen.add(mandatoryId);
    const modality = c.modality === "deontic" ? ({ modality: "deontic" } as const) : {};
    constraints.push({
      type: "exclusion",
      id: ownId,
      name: "",
      ...modality,
      roleSequences: operandRoles(c).map((r) => [toNormaId(r)]),
      exclusiveOrMandatoryRef: mandatoryId,
    });
    constraints.push({
      type: "mandatory",
      id: mandatoryId,
      name: "",
      ...modality,
      isSimple: false,
      isImplied: false,
      roleRefs: operandRoles(c).map(toNormaId),
      exclusiveOrExclusionRef: ownId,
    });
    return ownId;
  }
  const written = writeConstraint(c, ownId, preferred);
  if (!written || seen.has(written.id)) return undefined;
  seen.add(written.id);
  constraints.push(written);
  return written.id;
}

/**
 * A role's cardinality constraints, in the order its fact type holds them.
 * NORMA's Role carries one CardinalityRestriction, so the writer writes the
 * first and the export reports the rest (`unwrittenRoleCardinalities`): one
 * rule picks which is written, for both (barwise-icw).
 */
function roleCardinalities(ft: FactType, roleId: string): CardinalityConstraint[] {
  return ft.internalConstraints.filter(
    (c): c is CardinalityConstraint => c.type === "cardinality" && c.roleId === roleId,
  );
}

/**
 * The role cardinalities a NORMA export leaves out: every one after a
 * role's first (an alethic beside a deontic, or a merge's duplicate), which
 * NORMA has no seat for. The export reports each as a constraint spec, so
 * none is dropped without a word.
 */
export function unwrittenRoleCardinalities(model: OrmModel): ConstraintInView[] {
  return model.factTypes.flatMap((ft) =>
    ft.roles.flatMap((role) =>
      roleCardinalities(ft, role.id)
        .slice(1)
        .map((c) => [c, ft] as ConstraintInView)
    )
  );
}

/**
 * The CardinalityRestriction for a role's first cardinality, under the
 * constraint's own id, which goes through the same repeat rule as every
 * other constraint id (`writeTopLevel`): a repeat is dropped whole, so the
 * document never carries one id twice (barwise-icw).
 */
function writeRoleCardinality(
  ft: FactType,
  role: Role,
  seen: Set<string>,
): NonNullable<NormaRole["cardinality"]> | undefined {
  const card = roleCardinalities(ft, role.id)[0];
  if (!card) return undefined;
  const id = toNormaId(constraintId(card));
  if (seen.has(id)) return undefined;
  seen.add(id);
  return {
    id,
    ranges: [{ from: card.min, ...(card.max !== "unbounded" ? { to: card.max } : {}) }],
    ...(card.modality === "deontic" ? { modality: "deontic" as const } : {}),
  };
}

function writeRole(
  model: OrmModel,
  ft: FactType,
  role: Role,
  popGraph: PopulationGraph,
  seen: Set<string>,
): NormaRole {
  const isMandatory = ft.internalConstraints.some(
    (c) => c.type === "mandatory" && c.roleId === role.id,
  );
  const cardinality = writeRoleCardinality(ft, role, seen);
  const roleInstances = popGraph.roleDeclsByRole.get(toNormaId(role.id));
  return {
    id: toNormaId(role.id),
    // A role named as its player is how the importer names one NORMA left
    // unnamed (iri-identity 6c), so it is written unnamed again: NORMA shows
    // it by its player all the same, and a round trip leaves Name="" as is.
    name: role.name === model.getObjectType(role.playerId)?.name ? "" : role.name,
    playerRef: toNormaId(role.playerId),
    isMandatory,
    multiplicity: "Unspecified",
    ...(roleInstances ? { roleInstances } : {}),
    ...(cardinality ? { cardinality } : {}),
  };
}

/**
 * Whether NORMA lists a constraint in its fact's InternalConstraints:
 * internal uniqueness, simple mandatory, single-role frequency, a
 * role-level value constraint, or a ring. External uniqueness and the
 * set-comparison/partition constraints span fact types and are emitted only
 * at the top level. This is NORMA's list, not barwise's placement rule
 * (core's `isInternalConstraint`): NORMA writes a value comparison at the
 * top level although barwise keeps it in its fact type, and carries
 * cardinality on the role.
 */
function listedInInternalConstraints(c: Constraint): boolean {
  switch (c.type) {
    case "internal_uniqueness":
    case "mandatory":
    case "frequency":
    case "value_constraint":
    case "ring":
      return true;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Constraints
// ---------------------------------------------------------------------------

/**
 * A constraint's id. Since format 4.0 the model leaves a constraint whose
 * sentence cannot be minted unnamed (iri-identity decision 19), and NORMA
 * states every constraint's id, so such a constraint takes one built from
 * the hash `constraintRef` gives what it states: the same on every export,
 * unlike the positional `<ft>_c<i>` id the writer once fell back to, which
 * moved when a constraint was inserted before it, and an NCName, which
 * `constraintRef` itself is not.
 */
function constraintId(c: Constraint): string {
  return c.id ?? `unnamed_${c.type}_${constraintRef(c).split("#").pop()}`;
}

function writeConstraint(
  c: Constraint,
  id: NormaId,
  preferred: ReadonlySet<string>,
): NormaConstraint | undefined {
  const modality = c.modality === "deontic" ? ({ modality: "deontic" } as const) : {};
  switch (c.type) {
    case "internal_uniqueness":
      return {
        type: "uniqueness",
        id,
        name: "",
        ...modality,
        isInternal: true,
        isPreferred: c.id !== undefined && preferred.has(c.id),
        roleRefs: c.roleIds.map(toNormaId),
      };
    case "external_uniqueness":
      return {
        type: "uniqueness",
        id,
        name: "",
        ...modality,
        isInternal: false,
        isPreferred: c.id !== undefined && preferred.has(c.id),
        roleRefs: c.roleIds.map(toNormaId),
      };
    case "mandatory":
      return {
        type: "mandatory",
        id,
        name: "",
        ...modality,
        isSimple: true,
        isImplied: false,
        roleRefs: [toNormaId(c.roleId)],
      };
    case "disjunctive_mandatory":
      return {
        type: "mandatory",
        id,
        name: "",
        ...modality,
        isSimple: false,
        isImplied: false,
        roleRefs: operandRoles(c).map(toNormaId),
      };
    case "frequency":
      return {
        type: "frequency",
        id,
        name: "",
        ...modality,
        min: c.min,
        max: c.max,
        roleRefs: c.roleIds.map(toNormaId),
      };
    case "value_constraint":
      return {
        type: "value_constraint",
        id,
        name: "",
        ...modality,
        roleRefs: c.roleId ? [toNormaId(c.roleId)] : [],
        values: [...c.values],
        ...(c.ranges && c.ranges.length > 0 ? { ranges: c.ranges.map((r) => ({ ...r })) } : {}),
      };
    case "subset":
      return {
        type: "subset",
        id,
        name: "",
        ...modality,
        subsetRoleRefs: c.subsetRoleIds.map(toNormaId),
        supersetRoleRefs: c.supersetRoleIds.map(toNormaId),
      };
    case "equality":
      return {
        type: "equality",
        id,
        name: "",
        ...modality,
        roleSequences: [c.roleIds1.map(toNormaId), c.roleIds2.map(toNormaId)],
      };
    case "exclusion":
      return {
        type: "exclusion",
        id,
        name: "",
        ...modality,
        roleSequences: operandRoles(c).map((r) => [toNormaId(r)]),
      };
    case "exclusive_or":
      // Emitted by writeFactType as NORMA's coupled exclusion +
      // disjunctive-mandatory pair; never reaches this switch.
      return undefined;
    case "ring":
      return {
        type: "ring",
        id,
        name: "",
        ...modality,
        ringType: c.ringType as NormaRingType,
        roleRefs: [toNormaId(c.roleId1), toNormaId(c.roleId2)],
      };
    case "join_subset": {
      const subsetRefs = joinOperandRoleRefs(c.subset);
      const supersetRefs = joinOperandRoleRefs(c.superset);
      const subsetJoinPath = writeJoinPath(c.subset, derivedNormaId(id, "_jp0"));
      const supersetJoinPath = writeJoinPath(c.superset, derivedNormaId(id, "_jp1"));
      if (!subsetRefs || !supersetRefs || !subsetJoinPath || !supersetJoinPath) return undefined;
      return {
        type: "subset",
        id,
        name: "",
        ...modality,
        subsetRoleRefs: subsetRefs,
        supersetRoleRefs: supersetRefs,
        subsetJoinPath,
        supersetJoinPath,
      };
    }
    case "cardinality":
      // Carried on the role itself (UnaryRoleCardinalityConstraint inside
      // the Role's CardinalityRestriction), never as a top-level constraint.
      return undefined;
    case "value_comparison":
      return {
        type: "value_comparison",
        id,
        name: "",
        ...modality,
        operator: valueComparisonOperatorToNorma[c.operator],
        roleRefs: [toNormaId(c.roleId1), toNormaId(c.roleId2)],
      };
    case "join_ring": {
      // A ring whose one role sequence carries the path, as NORMA's
      // RingConstraintType (SetConstraintWithJoinType) states it. Not listed
      // in any fact's InternalConstraints; the importer's ring pass reads it.
      const roleRefs = joinOperandRoleRefs(c.operand);
      const joinPath = writeJoinPath(c.operand, derivedNormaId(id, "_jp0"));
      if (!roleRefs || !joinPath) return undefined;
      return {
        type: "ring",
        id,
        name: "",
        ...modality,
        ringType: c.ringType,
        roleRefs,
        joinPath,
      };
    }
    case "join_equality":
    case "join_exclusion": {
      const roleSequences: string[][] = [];
      const joinPaths: NormaJoinPath[] = [];
      for (let i = 0; i < c.operands.length; i++) {
        const refs = joinOperandRoleRefs(c.operands[i]!);
        const joinPath = writeJoinPath(c.operands[i]!, derivedNormaId(id, `_jp${i}`));
        if (!refs || !joinPath) return undefined;
        roleSequences.push(refs);
        joinPaths.push(joinPath);
      }
      return {
        type: c.type === "join_equality" ? "equality" : "exclusion",
        id,
        name: "",
        ...modality,
        roleSequences,
        joinPaths,
      };
    }
    default:
      return undefined;
  }
}

/** barwise comparison operators -> NORMA's ValueComparisonOperatorValues. */
const valueComparisonOperatorToNorma: Record<
  ValueComparisonOperator,
  NormaValueComparisonOperator
> = {
  "<": "LessThan",
  "<=": "LessThanOrEqual",
  "=": "Equal",
  "<>": "NotEqual",
  ">=": "GreaterThanOrEqual",
  ">": "GreaterThan",
};

// ---------------------------------------------------------------------------
// Join paths
// ---------------------------------------------------------------------------

/**
 * The concrete role each projected path node maps to in the constraint's
 * role sequence: node 0 is the first hop's entry role (played by the
 * root), node k is the exit role of step k. Returns undefined for an
 * operand whose projection points outside its path.
 */
function joinOperandRoleRefs(o: JoinOperand): NormaId[] | undefined {
  const refs: NormaId[] = [];
  for (const node of o.projection) {
    if (node === 0) {
      const step = o.path.steps[0];
      if (!step) return undefined;
      refs.push(toNormaId(step.entry));
    } else {
      const step = o.path.steps[node - 1];
      if (!step) return undefined;
      refs.push(toNormaId(step.exit));
    }
  }
  return refs.length > 0 ? refs : undefined;
}

/**
 * Re-expand a JoinOperand into NORMA's purpose-tagged apparatus: entry
 * roles carry no Purpose (first hop) or PostInnerJoin (later hops), exit
 * roles carry SameFactType, and the projection maps each constraint role
 * to the pathed role at its node. Ids derive deterministically from the
 * constraint id so export stays a pure function of the model.
 */
function writeJoinPath(o: JoinOperand, id: NormaId): NormaJoinPath | undefined {
  if (o.path.steps.length === 0) return undefined;

  const pathedRoles: NormaPathedRole[] = [];
  o.path.steps.forEach((step, i) => {
    pathedRoles.push({
      id: derivedNormaId(id, `_p${2 * i}`),
      roleRef: toNormaId(step.entry),
      purpose: i === 0 ? "None" : "PostInnerJoin",
    });
    pathedRoles.push({
      id: derivedNormaId(id, `_p${2 * i + 1}`),
      roleRef: toNormaId(step.exit),
      purpose: "SameFactType",
    });
  });

  // Node 0 projects from the first entry; node k from the exit of step k.
  const pathedIdForNode = (node: number): NormaId =>
    node === 0 ? derivedNormaId(id, "_p0") : derivedNormaId(id, `_p${2 * node - 1}`);
  const roleRefs = joinOperandRoleRefs(o);
  if (!roleRefs) return undefined;

  return {
    id,
    rolePath: {
      id: derivedNormaId(id, "_rp"),
      rootObjectTypeRef: toNormaId(o.path.root),
      pathedRoles,
    },
    projections: o.projection.map((node, i) => ({
      constraintRoleRef: roleRefs[i]!,
      pathedRoleRef: pathedIdForNode(node),
    })),
  };
}

// ---------------------------------------------------------------------------
// Subtype facts
// ---------------------------------------------------------------------------

/**
 * The roles of a constraint that can instead constrain subtypes. One over
 * subtypes never reaches the role writers -- `writeSubtypeFacts` writes it
 * -- so reaching here with one is a defect, reported rather than written as
 * a constraint over no roles.
 */
function operandRoles(c: RoleOrSubtypeOperand): readonly string[] {
  if (c.roleIds) return c.roleIds;
  throw new Error("A constraint over subtypes is written with its subtype facts.");
}

function writeSubtypeFacts(
  model: OrmModel,
  out: NormaSubtypeFact[],
  constraints: NormaConstraint[],
): void {
  // Each subtype fact's supertype meta-role, which NORMA's partition
  // constraints are written over.
  const metaRole = new Map<string, { roleId: string; supertypeId: string; }>();
  for (const sf of model.subtypeFacts) {
    const id = toNormaId(subtypeFactRef(sf));
    const subtypeRoleId = derivedNormaId(id, "_sub");
    const supertypeRoleId = derivedNormaId(id, "_super");
    out.push({
      id,
      subtypeRoleId,
      subtypePlayerRef: toNormaId(sf.subtypeId),
      supertypeRoleId,
      supertypePlayerRef: toNormaId(sf.supertypeId),
      providesIdentification: sf.providesIdentification,
    });
    metaRole.set(subtypeFactRef(sf), { roleId: supertypeRoleId, supertypeId: sf.supertypeId });
  }

  // Each constraint over subtypes, over the meta-roles of the subtype facts
  // it names and no others: an exclusive-or as an exclusion and a
  // disjunctive mandatory, as NORMA states a partition. A disjunctive
  // mandatory over one subtype ("Each Person is an Employee") is NORMA's
  // simple mandatory on that supertype meta-role, which the importer reads
  // back as one (barwise-yx8). An exclusion or exclusive-or over one
  // subtype states nothing NORMA can draw and is not written. Each id is
  // derived from its kind and supertype, so one model exports it the same
  // every time; a second constraint of one kind over one supertype takes its
  // own id.
  const used = new Set<string>();
  const idFor = (kind: "excl" | "exh", supertypeId: string, c: Constraint) => {
    const byGroup = toNormaId(`subtype_${kind}_${supertypeId}`);
    const chosen = used.has(byGroup)
      ? toNormaId(`subtype_${kind}_${constraintId(c)}`)
      : byGroup;
    used.add(chosen);
    return chosen;
  };
  for (const c of model.constraints) {
    const named = subtypeFactIdsOf(c).flatMap((id) => metaRole.get(id) ?? []);
    if (named.length === 1 && c.type === "disjunctive_mandatory") {
      constraints.push({
        type: "mandatory",
        id: idFor("exh", named[0]!.supertypeId, c),
        name: "",
        ...(c.modality === "deontic" ? ({ modality: "deontic" } as const) : {}),
        isSimple: true,
        isImplied: false,
        roleRefs: [asNormaId(named[0]!.roleId)],
      });
      continue;
    }
    if (named.length < 2) continue;
    const supertypeId = named[0]!.supertypeId;
    // One over two supertypes, which validation reports, is no partition
    // NORMA can read; it is not written.
    if (named.some((m) => m.supertypeId !== supertypeId)) continue;
    const roles = named.map((m) => m.roleId);
    const modality = c.modality === "deontic" ? ({ modality: "deontic" } as const) : {};
    if (c.type === "exclusion" || c.type === "exclusive_or") {
      constraints.push({
        type: "exclusion",
        id: idFor("excl", supertypeId, c),
        name: "",
        ...modality,
        roleSequences: roles.map((r) => [r]),
      });
    }
    if (c.type === "disjunctive_mandatory" || c.type === "exclusive_or") {
      constraints.push({
        type: "mandatory",
        id: idFor("exh", supertypeId, c),
        name: "",
        ...modality,
        isSimple: false,
        isImplied: false,
        roleRefs: roles.map(asNormaId),
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

/**
 * Canonical NORMA DataType tag-derived kind for each portable conceptual
 * type. Several NORMA kinds collapse to one conceptual name on import; the
 * inverse picks one representative kind per conceptual name. The conceptual
 * name (and length/scale) is what round-trips, not the original NORMA tag.
 */
const conceptualToNormaKind: Record<ConceptualDataTypeName, string> = {
  text: "variable_length_text",
  integer: "signed_integer_numeric",
  decimal: "decimal_numeric",
  money: "money_numeric",
  float: "floating_point_numeric",
  boolean: "true_or_false_logical",
  date: "date_temporal",
  time: "time_temporal",
  datetime: "date_and_time_temporal",
  timestamp: "auto_timestamp_temporal",
  auto_counter: "auto_counter_numeric",
  binary: "variable_length_raw_data",
  uuid: "unique_identifier",
  other: "variable_length_text",
};

/** Object-type population cardinality -> NORMA CardinalityRestriction. */
function writeCardinality(ot: ObjectType): NormaCardinality | undefined {
  const c = ot.cardinality;
  if (!c) return undefined;
  return {
    id: cardinalityId(toNormaId(ot.id)),
    ranges: [{ from: c.min, ...(c.max !== "unbounded" ? { to: c.max } : {}) }],
  };
}

/**
 * Fact-type derivation -> NORMA DerivationRule. Attribute defaults
 * (FullyDerived, NotStored) are omitted, so a model that never stated
 * the default round-trips cleanly.
 */
function writeDerivationRule(ft: FactType): NormaDerivationRule | undefined {
  const d = ft.derivation;
  if (!d) return undefined;
  return {
    id: derivedNormaId(toNormaId(ft.id), "_drule"),
    ...(d.kind === "semiderived" ? { completeness: "PartiallyDerived" as const } : {}),
    ...(d.storage === "derived_and_stored" ? { storage: "Stored" as const } : {}),
    noteId: derivedNormaId(toNormaId(ft.id), "_dnote"),
    noteBody: d.expression,
  };
}

// ---------------------------------------------------------------------------
// Diagram geometry (norma-export spec, workstream 2)
// ---------------------------------------------------------------------------

/** Barwise saved-layout coordinates are pixels; NORMA bounds are inches. */
const PX_PER_INCH = 96;

/** Estimated shape size in inches (positions round-trip; sizes are cosmetic). */
function estimateShapeSize(
  kind: "object_type" | "fact_type",
  name: string,
  arity: number,
): { width: number; height: number; } {
  if (kind === "fact_type") {
    return { width: 0.192 * Math.max(1, arity), height: 0.244 };
  }
  return { width: Math.max(0.6, 0.15 + name.length * 0.055), height: 0.25 };
}

/** Horizontal gap, in pixels, between shapes in the row of unpositioned object types. */
const PLACEMENT_GAP_X_PX = 60;
/** Gap between the lowest positioned shape and that row. */
const PLACEMENT_GAP_Y_PX = 150;
/** How far a generated shape moves down when its box would overlap a placed one. */
const PLACEMENT_NUDGE_PX = 40;
/** Clearance, in pixels, kept around every placed box. */
const PLACEMENT_MARGIN_PX = 10;

type Center = { x: number; y: number; };
/** A shape's box in barwise pixels: center and half-extents. */
type Box = Center & { hw: number; hh: number; };

/** Half-extents, in pixels, of an element's estimated shape. */
function halfExtents(element: ObjectType | FactType): { hw: number; hh: number; } {
  const isFact = "roles" in element;
  const size = estimateShapeSize(
    isFact ? "fact_type" : "object_type",
    element.name,
    isFact ? (element as FactType).roles.length : 0,
  );
  return { hw: (size.width * PX_PER_INCH) / 2, hh: (size.height * PX_PER_INCH) / 2 };
}

/**
 * Centers, in barwise pixels, for the shapes a diagram draws: the saved
 * position where there is one, otherwise a deterministic placement (see
 * `docs/specs/norma-export-view-scope.spec.md`). Object types without a
 * position go in a row below everything positioned, in model order, each
 * box starting a fixed gap after the previous one ends; a fact type
 * without one sits at the mean of its players' centers. A generated box
 * that would overlap a placed one (a unary on its player, two fact types
 * over the same pair, a midpoint inside a wide box) moves down until clear;
 * saved centers never move.
 */
function placeShapes(
  layout: DiagramLayout,
  objectTypes: readonly ObjectType[],
  factTypes: readonly FactType[],
): Map<string, Center> {
  const centers = new Map<string, Center>();
  const placed: Box[] = [];
  const overlaps = (b: Box) =>
    placed.some((p) =>
      Math.abs(p.x - b.x) < p.hw + b.hw + PLACEMENT_MARGIN_PX
      && Math.abs(p.y - b.y) < p.hh + b.hh + PLACEMENT_MARGIN_PX
    );
  const place = (element: ObjectType | FactType, c: Center) => {
    let box: Box = { ...c, ...halfExtents(element) };
    while (overlaps(box)) box = { ...box, y: box.y + PLACEMENT_NUDGE_PX };
    centers.set(element.id, { x: box.x, y: box.y });
    placed.push(box);
  };

  let minX = Infinity;
  let maxY = -Infinity;
  for (const element of [...objectTypes, ...factTypes]) {
    const pos = layout.positions[element.id];
    if (!pos) continue;
    centers.set(element.id, { x: pos.x, y: pos.y });
    placed.push({ x: pos.x, y: pos.y, ...halfExtents(element) });
    minX = Math.min(minX, pos.x);
    maxY = Math.max(maxY, pos.y);
  }

  const rowY = placed.length > 0 ? maxY + PLACEMENT_GAP_Y_PX : 100;
  let left = placed.length > 0 ? minX : 100;
  let first = true;
  for (const ot of objectTypes) {
    if (centers.has(ot.id)) continue;
    const { hw } = halfExtents(ot);
    // The first box is centered on the row's start; each later one starts
    // one gap after the previous box ends.
    const x = first ? left : left + hw;
    place(ot, { x, y: rowY });
    left = x + hw + PLACEMENT_GAP_X_PX;
    first = false;
  }

  for (const ft of factTypes) {
    if (centers.has(ft.id)) continue;
    const players = ft.roles.map((r) => centers.get(r.playerId)!);
    place(ft, {
      x: players.reduce((sum, c) => sum + c.x, 0) / players.length,
      y: players.reduce((sum, c) => sum + c.y, 0) / players.length,
    });
  }
  return centers;
}

/**
 * Emit one ORMDiagram per saved layout, drawing what the diagram panel
 * draws for that view: core's `viewMembership`, minus what the panel folds
 * away -- an entity that only objectifies a fact type (drawn as that fact
 * type) and a reference-mode value type with its identifying fact type
 * (drawn as the entity's "(.ref_mode)" label). A saved position is the
 * element's center in pixels; NORMA AbsoluteBounds carries the top-left in
 * inches, so the estimated size recenters the box. Subtype links are not
 * emitted: NORMA draws them as connectors, which neither side persists.
 */
function writeDiagrams(model: OrmModel): NormaDiagram[] {
  const absorbed = absorbedReferenceModes(model);
  const pure = pureObjectifyingEntityIds(model);
  return model.diagramLayouts.map((layout, di) => {
    const members = viewMembership(model, layout);
    const objectTypes = model.objectTypes.filter((ot) =>
      members.objectTypeIds.has(ot.id) && !pure.has(ot.id) && !absorbed.valueTypeIds.has(ot.id)
    );
    // A fact type is drawn only when every player is: placement centers it
    // between them, so the check is here rather than assumed.
    const drawn = new Set(objectTypes.map((ot) => ot.id));
    const factTypes = model.factTypes.filter((ft) =>
      members.factTypeIds.has(ft.id)
      && !absorbed.factTypeIds.has(ft.id)
      && ft.roles.every((r) => drawn.has(r.playerId))
    );
    const centers = placeShapes(layout, objectTypes, factTypes);
    const shape = (
      element: ObjectType | FactType,
      kind: "object_type" | "fact_type",
      arity: number,
    ): NormaShape => {
      const pos = centers.get(element.id)!;
      const size = estimateShapeSize(kind, element.name, arity);
      return {
        id: derivedNormaId(toNormaId(element.id), `_shape${di}`),
        kind,
        subjectRef: toNormaId(element.id),
        x: pos.x / PX_PER_INCH - size.width / 2,
        y: pos.y / PX_PER_INCH - size.height / 2,
        width: size.width,
        height: size.height,
      };
    };
    const shapes = [
      ...objectTypes.map((ot) => shape(ot, "object_type", 0)),
      ...factTypes.map((ft) => shape(ft, "fact_type", ft.roles.length)),
    ];
    const slug = layout.name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return {
      id: toNormaId(`diagram_${slug || String(di)}`),
      name: layout.name,
      shapes,
    };
  });
}

/**
 * Not a model id, so not through `toNormaId`: a token in NORMA space that
 * `collectDataTypes` reads the kind back out of. Every kind is an NCName.
 */
function dataTypeIdFor(name: ConceptualDataTypeName): NormaId {
  return asNormaId(`_dt_${conceptualToNormaKind[name]}`);
}

/** Collect the distinct DataType definitions referenced by value types. */
function collectDataTypes(valueTypes: readonly NormaValueType[]): NormaDataType[] {
  const byId = new Map<string, NormaDataType>();
  for (const vt of valueTypes) {
    if (!vt.dataTypeRef) continue;
    if (byId.has(vt.dataTypeRef)) continue;
    const kind = vt.dataTypeRef.replace(/^_dt_/, "");
    // dataTypeRef is a *Ref: already a token in NORMA space, so this
    // asserts provenance rather than converting. The 28 *Ref fields stay
    // `string` in this workstream -- see the spec's WS1 note.
    byId.set(vt.dataTypeRef, { id: asNormaId(vt.dataTypeRef), kind });
  }
  return [...byId.values()];
}
