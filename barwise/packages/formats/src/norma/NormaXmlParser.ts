/**
 * Low-level parser that converts NORMA .orm XML text into intermediate
 * NormaDocument objects.
 *
 * This module handles the raw XML structure and produces typed objects
 * that the NormaToOrmMapper can consume. It does not validate referential
 * integrity -- that is the mapper's responsibility.
 */
import { XMLParser } from "fast-xml-parser";
import { asNormaId, type NormaId } from "./normaId.js";
import type {
  NormaCardinality,
  NormaCardinalityRange,
  NormaConstraint,
  NormaDataType,
  NormaDerivationRule,
  NormaDiagram,
  NormaDocument,
  NormaEntityType,
  NormaEntityTypeInstance,
  NormaFactType,
  NormaFactTypeInstance,
  NormaJoinPath,
  NormaJoinProjection,
  NormaMultiplicity,
  NormaObjectifiedType,
  NormaPathedRole,
  NormaPathedRolePurpose,
  NormaReading,
  NormaReadingOrder,
  NormaRingType,
  NormaRole,
  NormaRoleInstanceDecl,
  NormaShape,
  NormaSubtypeFact,
  NormaValueComparisonOperator,
  NormaValueConstraintInline,
  NormaValueRange,
  NormaValueType,
  NormaValueTypeInstance,
} from "./NormaXmlTypes.js";

/**
 * Error thrown when the XML cannot be parsed or does not have the
 * expected NORMA structure.
 */
export class NormaParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NormaParseError";
  }
}

// The NORMA XML namespace prefix we expect after parsing.
// fast-xml-parser strips namespace URIs and uses prefixes as-is when
// configured with removeNSPrefix: true.

/**
 * Parse a NORMA .orm XML string into a NormaDocument.
 *
 * @throws NormaParseError if the XML is malformed or missing required
 *         NORMA elements.
 */
export function parseNormaXml(xml: string): NormaDocument {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    removeNSPrefix: true,
    isArray: (tagName) => arrayTags.has(tagName),
    trimValues: true,
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(xml) as Record<string, unknown>;
  } catch (err) {
    throw new NormaParseError(
      `Failed to parse XML: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Navigate to the ORMModel element.
  const root = parsed["ORM2"] as Record<string, unknown> | undefined;
  if (!root) {
    throw new NormaParseError("Missing root ORM2 element.");
  }

  const ormModel = root["ORMModel"] as Record<string, unknown> | undefined;
  if (!ormModel) {
    throw new NormaParseError("Missing ORMModel element inside ORM2.");
  }

  const modelId = asNormaId(attr(ormModel, "id") ?? "");
  const modelName = attr(ormModel, "Name") ?? "Unnamed";

  // Parse each section.
  const objects = child(ormModel, "Objects") as Record<string, unknown> | undefined;
  const facts = child(ormModel, "Facts") as Record<string, unknown> | undefined;
  const constraints = child(ormModel, "Constraints") as Record<string, unknown> | undefined;
  const dataTypesSection = child(ormModel, "DataTypes") as Record<string, unknown> | undefined;

  const entityTypes = parseEntityTypes(objects);
  const valueTypes = parseValueTypes(objects);
  const objectifiedTypes = parseObjectifiedTypes(objects);
  const factTypes = parseFactTypes(facts, internalConstraintOrder(xml));
  const subtypeFacts = parseSubtypeFacts(facts);
  const parsedConstraints = parseConstraints(constraints);
  const dataTypes = parseDataTypes(dataTypesSection);

  return {
    modelId,
    modelName,
    entityTypes,
    valueTypes,
    objectifiedTypes,
    factTypes,
    subtypeFacts,
    constraints: parsedConstraints,
    modelNote: parseModelNote(ormModel),
    dataTypes,
    diagrams: parseDiagrams(root),
  };
}

// ---- Tags that should always be parsed as arrays ----

const arrayTags = new Set([
  "CardinalityRange",
  "EntityType",
  "FactTypeShape",
  "ObjectTypeShape",
  "ORMDiagram",
  "ValueType",
  "ObjectifiedType",
  "Fact",
  "SubtypeFact",
  "ImpliedFact",
  "Role",
  "SubtypeMetaRole",
  "SupertypeMetaRole",
  "ReadingOrder",
  "Reading",
  "UniquenessConstraint",
  "MandatoryConstraint",
  "FrequencyConstraint",
  "ValueConstraint",
  "SubsetConstraint",
  "ExclusionConstraint",
  "EqualityConstraint",
  "RingConstraint",
  "ValueComparisonConstraint",
  "ValueRange",
  "ModelNote",
  "EntityTypeInstance",
  "ValueTypeInstance",
  "FactTypeInstance",
  "EntityTypeRoleInstance",
  "EntityTypeUnaryRoleInstance",
  "ValueTypeRoleInstance",
  "FactTypeRoleInstance",
  "RoleSequence",
  "PathedRole",
  "JoinPathProjection",
  "ConstraintRoleProjection",
]);

// ---- Helpers ----

function attr(el: Record<string, unknown>, name: string): string | undefined {
  const v = el[`@_${name}`];
  return v != null ? String(v) : undefined;
}

function child(
  el: Record<string, unknown>,
  name: string,
): unknown {
  return el[name];
}

function asArray(val: unknown): Record<string, unknown>[] {
  if (val == null) return [];
  if (Array.isArray(val)) return val as Record<string, unknown>[];
  return [val as Record<string, unknown>];
}

// ---- Object Type Parsing ----

function parseEntityTypes(
  objects: Record<string, unknown> | undefined,
): NormaEntityType[] {
  if (!objects) return [];
  return asArray(objects["EntityType"]).map((et) => {
    const playedRoles = child(et, "PlayedRoles") as Record<string, unknown> | undefined;
    const prefId = child(et, "PreferredIdentifier") as Record<string, unknown> | undefined;
    const defs = parseDefinitionText(et);

    return {
      id: asNormaId(attr(et, "id") ?? ""),
      name: attr(et, "Name") ?? "",
      referenceMode: attr(et, "_ReferenceMode"),
      preferredIdentifier: prefId ? attr(prefId, "ref") : undefined,
      playedRoleRefs: parseRoleRefs(playedRoles),
      definition: defs,
      note: parseNotesText(et),
      independent: attr(et, "IsIndependent") === "true",
      cardinality: parseCardinalityRestriction(et),
      ...withInstances(parseEntityInstances(et)),
    };
  });
}

function parseValueTypes(
  objects: Record<string, unknown> | undefined,
): NormaValueType[] {
  if (!objects) return [];
  return asArray(objects["ValueType"]).map((vt) => {
    const playedRoles = child(vt, "PlayedRoles") as Record<string, unknown> | undefined;
    const defs = parseDefinitionText(vt);
    const valueRestriction = child(vt, "ValueRestriction") as Record<string, unknown> | undefined;
    const cdt = child(vt, "ConceptualDataType") as Record<string, unknown> | undefined;
    // DefaultValue is a text element; fast-xml-parser may coerce numeric
    // text, so normalize back to the string form.
    const rawDefault = (vt as Record<string, unknown>)["DefaultValue"];
    const defaultValue =
      rawDefault !== undefined && rawDefault !== null && typeof rawDefault !== "object"
        ? String(rawDefault)
        : undefined;

    const lengthStr = cdt ? attr(cdt, "Length") : undefined;
    const scaleStr = cdt ? attr(cdt, "Scale") : undefined;
    const dtLength = lengthStr ? parseInt(lengthStr, 10) : undefined;
    const dtScale = scaleStr ? parseInt(scaleStr, 10) : undefined;

    return {
      id: asNormaId(attr(vt, "id") ?? ""),
      name: attr(vt, "Name") ?? "",
      playedRoleRefs: parseRoleRefs(playedRoles),
      definition: defs,
      note: parseNotesText(vt),
      valueConstraint: valueRestriction
        ? parseValueRestriction(valueRestriction)
        : undefined,
      dataTypeRef: cdt ? asNormaId(attr(cdt, "ref") ?? "") : undefined,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      dataTypeLength: dtLength !== undefined && !isNaN(dtLength) ? dtLength : undefined,
      dataTypeScale: dtScale !== undefined && !isNaN(dtScale) ? dtScale : undefined,
      independent: attr(vt, "IsIndependent") === "true",
      cardinality: parseCardinalityRestriction(vt),
      ...withInstances(parseValueInstances(vt)),
    };
  });
}

function parseObjectifiedTypes(
  objects: Record<string, unknown> | undefined,
): NormaObjectifiedType[] {
  if (!objects) return [];
  return asArray(objects["ObjectifiedType"]).map((ot) => {
    const nested = child(ot, "NestedPredicate") as Record<string, unknown> | undefined;
    const playedRoles = child(ot, "PlayedRoles") as Record<string, unknown> | undefined;
    const prefId = child(ot, "PreferredIdentifier") as Record<string, unknown> | undefined;
    const defs = parseDefinitionText(ot);

    return {
      id: asNormaId(attr(ot, "id") ?? ""),
      name: attr(ot, "Name") ?? "",
      nestedFactTypeRef: nested ? asNormaId(attr(nested, "ref") ?? "") : asNormaId(""),
      ...(nested && attr(nested, "id")
        ? { nestedPredicateId: asNormaId(attr(nested, "id")!) }
        : {}),
      referenceMode: attr(ot, "_ReferenceMode"),
      note: parseNotesText(ot),
      preferredIdentifier: prefId ? attr(prefId, "ref") : undefined,
      playedRoleRefs: parseRoleRefs(playedRoles),
      definition: defs,
      cardinality: parseCardinalityRestriction(ot),
    };
  });
}

function parseRoleRefs(
  playedRoles: Record<string, unknown> | undefined,
): NormaId[] {
  if (!playedRoles) return [];
  return asArray(playedRoles["Role"]).map(
    (r) => asNormaId(attr(r, "ref") ?? ""),
  );
}

function parseDefinitionText(
  el: Record<string, unknown>,
): string | undefined {
  const defs = child(el, "Definitions") as Record<string, unknown> | undefined;
  if (!defs) return undefined;
  const defn = child(defs, "Definition") as Record<string, unknown> | undefined;
  if (!defn) return undefined;
  const text = child(defn, "DefinitionText");
  return text != null ? String(text) : undefined;
}

/** Notes > Note > Text on any element (mirrors parseDefinitionText). */
function parseNotesText(
  el: Record<string, unknown>,
): string | undefined {
  const notes = child(el, "Notes") as Record<string, unknown> | undefined;
  if (!notes) return undefined;
  const note = child(notes, "Note") as Record<string, unknown> | undefined;
  if (!note) return undefined;
  const text = child(note, "Text");
  return text != null && typeof text !== "object" ? String(text) : undefined;
}

/**
 * The model-level note: the ORMModel's own Notes text plus any floating
 * ModelNote texts, blank-line separated so no note text drops.
 */
function parseModelNote(
  ormModel: Record<string, unknown>,
): string | undefined {
  const parts: string[] = [];
  const own = parseNotesText(ormModel);
  if (own) parts.push(own);
  const modelNotes = child(ormModel, "ModelNotes") as Record<string, unknown> | undefined;
  if (modelNotes) {
    for (const mn of asArray(modelNotes["ModelNote"])) {
      const text = child(mn, "Text");
      if (text != null && typeof text !== "object") parts.push(String(text));
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

function parseValueRestriction(
  vr: Record<string, unknown>,
): NormaValueConstraintInline | undefined {
  // ValueConstraint is in arrayTags, so it parses as an array.
  const vcs = asArray(vr["ValueConstraint"]);
  const vc = vcs.length > 0 ? vcs[0] : undefined;
  if (!vc) return undefined;
  const rangesEl = child(vc, "ValueRanges") as Record<string, unknown> | undefined;
  if (!rangesEl) return undefined;

  const { values, ranges } = parseValueRanges(rangesEl);
  if (values.length === 0 && ranges.length === 0) return undefined;
  return ranges.length > 0 ? { values, ranges } : { values };
}

/**
 * Parse a NORMA `ValueRanges` element into enumerated values and ranges.
 *
 * A NORMA `ValueRange` with `MinValue === MaxValue` (both inclusive) is an
 * enumerated value; anything else -- a genuine range or an open-ended bound
 * -- becomes a range. NORMA marks an exclusive bound with
 * `MinInclusion`/`MaxInclusion="Open"`; an absent or empty bound is
 * open-ended.
 */
function parseValueRanges(
  rangesEl: Record<string, unknown>,
): { values: string[]; ranges: NormaValueRange[]; } {
  const values: string[] = [];
  const ranges: NormaValueRange[] = [];

  for (const range of asArray(rangesEl["ValueRange"])) {
    const rawMin = attr(range, "MinValue");
    const rawMax = attr(range, "MaxValue");
    const min = rawMin !== undefined && rawMin !== "" ? rawMin : undefined;
    const max = rawMax !== undefined && rawMax !== "" ? rawMax : undefined;
    const minInclusive = attr(range, "MinInclusion") !== "Open";
    const maxInclusive = attr(range, "MaxInclusion") !== "Open";

    if (min !== undefined && min === max && minInclusive && maxInclusive) {
      values.push(min); // A single enumerated value.
      continue;
    }
    if (min === undefined && max === undefined) continue; // Degenerate.

    const r: {
      min?: string;
      max?: string;
      minInclusive?: boolean;
      maxInclusive?: boolean;
    } = {};
    if (min !== undefined) r.min = min;
    if (max !== undefined) r.max = max;
    if (!minInclusive) r.minInclusive = false;
    if (!maxInclusive) r.maxInclusive = false;
    ranges.push(r);
  }

  return { values, ranges };
}

// ---- Fact Type Parsing ----

function parseFactTypes(
  facts: Record<string, unknown> | undefined,
  constraintOrder: readonly (readonly NormaId[])[],
): NormaFactType[] {
  if (!facts) return [];
  // Only parse <Fact>, skip <SubtypeFact> and <ImpliedFact>.
  return asArray(facts["Fact"]).map((ft, i) => {
    const factRoles = child(ft, "FactRoles") as Record<string, unknown> | undefined;
    const readingOrders = child(ft, "ReadingOrders") as Record<string, unknown> | undefined;
    const defs = parseDefinitionText(ft);

    return {
      id: asNormaId(attr(ft, "id") ?? ""),
      name: attr(ft, "_Name") ?? "",
      roles: parseRoles(factRoles),
      readingOrders: parseReadingOrders(readingOrders),
      internalConstraintRefs: constraintOrder[i] ?? [],
      definition: defs,
      note: parseNotesText(ft),
      derivationRule: parseDerivationRule(ft),
      ...withInstances(parseFactInstances(ft)),
    };
  });
}

function parseRoles(
  factRoles: Record<string, unknown> | undefined,
): NormaRole[] {
  if (!factRoles) return [];
  return asArray(factRoles["Role"]).map((r) => {
    const playerEl = child(r, "RolePlayer") as Record<string, unknown> | undefined;
    const cardinality = parseCardinalityRestriction(r, "UnaryRoleCardinalityConstraint");
    const roleInstances = parseRoleInstanceDecls(r);
    return {
      id: asNormaId(attr(r, "id") ?? ""),
      name: attr(r, "Name") ?? "",
      playerRef: playerEl ? asNormaId(attr(playerEl, "ref") ?? "") : asNormaId(""),
      isMandatory: attr(r, "_IsMandatory") === "true",
      multiplicity: parseMultiplicity(attr(r, "_Multiplicity")),
      ...(cardinality ? { cardinality } : {}),
      ...(roleInstances.length > 0 ? { roleInstances } : {}),
    };
  });
}

/** Spread helper: include an instances field only when non-empty. */
function withInstances<T>(instances: readonly T[]): { instances?: readonly T[]; } {
  return instances.length > 0 ? { instances } : {};
}

/**
 * Role-instance declarations on a Role element: RoleInstances >
 * (EntityTypeRoleInstance | ValueTypeRoleInstance | FactTypeRoleInstance),
 * each with an id and a ref to an object-type instance. The tag records
 * the consuming instance kind.
 */
function parseRoleInstanceDecls(
  role: Record<string, unknown>,
): NormaRoleInstanceDecl[] {
  const container = child(role, "RoleInstances") as Record<string, unknown> | undefined;
  if (!container) return [];
  const decls: NormaRoleInstanceDecl[] = [];
  const tags: readonly [string, "entity" | "fact"][] = [
    ["EntityTypeRoleInstance", "entity"],
    ["ValueTypeRoleInstance", "fact"],
    ["FactTypeRoleInstance", "fact"],
  ];
  for (const [tag, consumer] of tags) {
    for (const el of asArray(container[tag])) {
      const id = attr(el, "id");
      const ref = attr(el, "ref");
      if (!id || !ref) continue;
      decls.push({ id: asNormaId(id), objectInstanceRef: asNormaId(ref), consumer });
    }
  }
  return decls;
}

/** Instances > ValueTypeInstance > Value (text; numeric text normalized to string). */
function parseValueInstances(
  vt: Record<string, unknown>,
): NormaValueTypeInstance[] {
  const container = child(vt, "Instances") as Record<string, unknown> | undefined;
  if (!container) return [];
  const instances: NormaValueTypeInstance[] = [];
  for (const el of asArray(container["ValueTypeInstance"])) {
    const id = attr(el, "id");
    const raw = el["Value"];
    if (!id || raw === undefined || raw === null || typeof raw === "object") continue;
    instances.push({ id: asNormaId(id), value: String(raw) });
  }
  return instances;
}

/** Instances > EntityTypeInstance > RoleInstances (refs to role-instance decls). */
function parseEntityInstances(
  et: Record<string, unknown>,
): NormaEntityTypeInstance[] {
  const container = child(et, "Instances") as Record<string, unknown> | undefined;
  if (!container) return [];
  const instances: NormaEntityTypeInstance[] = [];
  for (const el of asArray(container["EntityTypeInstance"])) {
    const id = attr(el, "id");
    if (!id) continue;
    const unaryRoleRefs = parseUnaryRoleRefs(el);
    instances.push({
      id: asNormaId(id),
      roleInstanceRefs: parseInstanceRoleRefs(el),
      ...(unaryRoleRefs.length > 0 ? { unaryRoleRefs } : {}),
    });
  }
  return instances;
}

/** EntityTypeUnaryRoleInstance refs: unary roles this instance populates. */
function parseUnaryRoleRefs(instance: Record<string, unknown>): NormaId[] {
  const container = child(instance, "RoleInstances") as Record<string, unknown> | undefined;
  if (!container) return [];
  const refs: NormaId[] = [];
  for (const el of asArray(container["EntityTypeUnaryRoleInstance"])) {
    const ref = attr(el, "ref");
    if (ref) refs.push(asNormaId(ref));
  }
  return refs;
}

/** Instances > FactTypeInstance > RoleInstances (refs to role-instance decls). */
function parseFactInstances(
  f: Record<string, unknown>,
): NormaFactTypeInstance[] {
  const container = child(f, "Instances") as Record<string, unknown> | undefined;
  if (!container) return [];
  const instances: NormaFactTypeInstance[] = [];
  for (const el of asArray(container["FactTypeInstance"])) {
    const id = attr(el, "id");
    if (!id) continue;
    instances.push({ id: asNormaId(id), roleInstanceRefs: parseInstanceRoleRefs(el) });
  }
  return instances;
}

/** The ref list inside an instance's RoleInstances container (any tag kind). */
function parseInstanceRoleRefs(instance: Record<string, unknown>): NormaId[] {
  const container = child(instance, "RoleInstances") as Record<string, unknown> | undefined;
  if (!container) return [];
  const refs: NormaId[] = [];
  for (const tag of ["EntityTypeRoleInstance", "ValueTypeRoleInstance", "FactTypeRoleInstance"]) {
    for (const el of asArray(container[tag])) {
      const ref = attr(el, "ref");
      // Declarations carry id + ref; consumer references carry ref only.
      if (ref && !attr(el, "id")) refs.push(asNormaId(ref));
    }
  }
  return refs;
}

function parseValueComparisonOperator(
  raw: string | undefined,
): NormaValueComparisonOperator {
  switch (raw) {
    case "Equal":
    case "NotEqual":
    case "LessThan":
    case "LessThanOrEqual":
    case "GreaterThan":
    case "GreaterThanOrEqual":
      return raw;
    default:
      return "Undefined";
  }
}

function parseMultiplicity(raw: string | undefined): NormaMultiplicity {
  switch (raw) {
    case "ZeroToOne":
      return "ZeroToOne";
    case "ZeroToMany":
      return "ZeroToMany";
    case "ExactlyOne":
      return "ExactlyOne";
    case "OneToMany":
      return "OneToMany";
    default:
      return "Unspecified";
  }
}

function parseReadingOrders(
  readingOrders: Record<string, unknown> | undefined,
): NormaReadingOrder[] {
  if (!readingOrders) return [];
  return asArray(readingOrders["ReadingOrder"]).map((ro) => {
    const readings = child(ro, "Readings") as Record<string, unknown> | undefined;
    const roleSeq = firstRoleSequence(ro);

    return {
      id: asNormaId(attr(ro, "id") ?? ""),
      readings: parseReadings(readings),
      roleSequence: roleSeq ? parseRoleSequenceRefs(roleSeq) : [],
    };
  });
}

function parseReadings(
  readings: Record<string, unknown> | undefined,
): NormaReading[] {
  if (!readings) return [];
  return asArray(readings["Reading"]).map((r) => ({
    id: asNormaId(attr(r, "id") ?? ""),
    data: String(child(r, "Data") ?? ""),
  }));
}

function parseRoleSequenceRefs(
  roleSeq: Record<string, unknown> | undefined,
): NormaId[] {
  if (!roleSeq) return [];
  return asArray(roleSeq["Role"]).map((r) => asNormaId(attr(r, "ref") ?? ""));
}

/**
 * Extract the first RoleSequence from a constraint element.
 * Since RoleSequence is in arrayTags, it always parses as an array.
 */
function firstRoleSequence(
  el: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const seqs = asArray(el["RoleSequence"]);
  return seqs.length > 0 ? seqs[0] : undefined;
}

/** The constraint kinds a fact's InternalConstraints may reference. */
const INTERNAL_CONSTRAINT_TAGS: ReadonlySet<string> = new Set([
  "UniquenessConstraint",
  "MandatoryConstraint",
  "FrequencyConstraint",
  "RingConstraint",
  "ValueConstraint",
  "SubsetConstraint",
  "ExclusionConstraint",
  "EqualityConstraint",
]);

/** A node of fast-xml-parser's `preserveOrder` output. */
type OrderedNode = Record<string, unknown>;

/** The children of each node in `nodes` whose tag is `tag`, in order. */
function orderedChildren(nodes: readonly OrderedNode[], tag: string): OrderedNode[][] {
  return nodes.flatMap((n) => (Array.isArray(n[tag]) ? [n[tag] as OrderedNode[]] : []));
}

/**
 * Each <Fact>'s InternalConstraints refs in document order, one list per
 * fact in the order the facts appear under the first <Facts>.
 *
 * The main parse groups an element's children by tag, so it reads every
 * UniquenessConstraint ref before any MandatoryConstraint ref. Phase 1
 * maps a fact's constraints in ref order, so that grouping reordered a
 * fact type's constraints on the first import and changed a barwise
 * model's NORMA export after one round trip (barwise-3px). This second,
 * order-preserving parse reads the same text for the one place order
 * matters; it walks the same path the main parse does, so its i-th list
 * belongs to the main parse's i-th fact.
 */
function internalConstraintOrder(xml: string): NormaId[][] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    removeNSPrefix: true,
    preserveOrder: true,
  });
  const doc = parser.parse(xml) as OrderedNode[];
  const model = orderedChildren(orderedChildren(doc, "ORM2")[0] ?? [], "ORMModel")[0] ?? [];
  const facts = orderedChildren(model, "Facts")[0] ?? [];
  return facts
    .filter((n) => Array.isArray(n["Fact"]))
    .map((fact) => {
      const ic = orderedChildren(fact["Fact"] as OrderedNode[], "InternalConstraints")[0] ?? [];
      return ic.flatMap((n) => {
        const tag = Object.keys(n).find((k) => k !== ":@");
        const ref = String((n[":@"] as Record<string, unknown> | undefined)?.["@_ref"] ?? "");
        return tag && INTERNAL_CONSTRAINT_TAGS.has(tag) && ref !== "" ? [asNormaId(ref)] : [];
      });
    });
}

// ---- Subtype Fact Parsing ----

function parseSubtypeFacts(
  facts: Record<string, unknown> | undefined,
): NormaSubtypeFact[] {
  if (!facts) return [];
  return asArray(facts["SubtypeFact"]).map((sf) => {
    const factRoles = child(sf, "FactRoles") as Record<string, unknown> | undefined;
    const providesId = attr(sf, "PreferredIdentificationPath") !== "false";

    let subtypeRoleId = asNormaId("");
    let subtypePlayerRef = asNormaId("");
    let supertypeRoleId = asNormaId("");
    let supertypePlayerRef = asNormaId("");

    if (factRoles) {
      // SubtypeMetaRole and SupertypeMetaRole
      const subtypeRoles = asArray(factRoles["SubtypeMetaRole"]);
      if (subtypeRoles.length > 0) {
        const sr = subtypeRoles[0]!;
        subtypeRoleId = asNormaId(attr(sr, "id") ?? "");
        const player = child(sr, "RolePlayer") as Record<string, unknown> | undefined;
        subtypePlayerRef = player ? asNormaId(attr(player, "ref") ?? "") : asNormaId("");
      }

      const supertypeRoles = asArray(factRoles["SupertypeMetaRole"]);
      if (supertypeRoles.length > 0) {
        const sr = supertypeRoles[0]!;
        supertypeRoleId = asNormaId(attr(sr, "id") ?? "");
        const player = child(sr, "RolePlayer") as Record<string, unknown> | undefined;
        supertypePlayerRef = player ? asNormaId(attr(player, "ref") ?? "") : asNormaId("");
      }
    }

    return {
      id: asNormaId(attr(sf, "id") ?? ""),
      subtypeRoleId,
      subtypePlayerRef,
      supertypeRoleId,
      supertypePlayerRef,
      providesIdentification: providesId,
    };
  });
}

// ---- Constraint Parsing ----

function parseConstraints(
  constraints: Record<string, unknown> | undefined,
): NormaConstraint[] {
  if (!constraints) return [];
  const result: NormaConstraint[] = [];

  // UniquenessConstraint
  for (const uc of asArray(constraints["UniquenessConstraint"])) {
    const roleSeqs = asArray(uc["RoleSequence"]);
    const roleRefs: NormaId[] = [];
    for (const seq of roleSeqs) {
      roleRefs.push(...asArray(seq["Role"]).map((r) => asNormaId(attr(r, "ref") ?? "")));
    }
    result.push({
      type: "uniqueness",
      id: asNormaId(attr(uc, "id") ?? ""),
      name: attr(uc, "Name") ?? "",
      ...(attr(uc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      isInternal: attr(uc, "IsInternal") === "true",
      isPreferred: attr(uc, "IsPreferred") === "true"
        || asArray(uc["PreferredIdentifierFor"]).length > 0,
      roleRefs,
    });
  }

  // MandatoryConstraint
  for (const mc of asArray(constraints["MandatoryConstraint"])) {
    const roleSeq = firstRoleSequence(mc);
    const xorExclusion = child(mc, "ExclusiveOrExclusionConstraint") as
      | Record<string, unknown>
      | undefined;
    result.push({
      type: "mandatory",
      id: asNormaId(attr(mc, "id") ?? ""),
      name: attr(mc, "Name") ?? "",
      ...(attr(mc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      isSimple: attr(mc, "IsSimple") === "true",
      isImplied: attr(mc, "IsImplied") === "true",
      roleRefs: roleSeq ? parseRoleSequenceRefs(roleSeq) : [],
      ...(xorExclusion && attr(xorExclusion, "ref")
        ? { exclusiveOrExclusionRef: asNormaId(attr(xorExclusion, "ref") ?? "") }
        : {}),
    });
  }

  // FrequencyConstraint
  for (const fc of asArray(constraints["FrequencyConstraint"])) {
    const roleSeq = firstRoleSequence(fc);
    const minStr = attr(fc, "MinFrequency");
    const maxStr = attr(fc, "MaxFrequency");
    result.push({
      type: "frequency",
      id: asNormaId(attr(fc, "id") ?? ""),
      name: attr(fc, "Name") ?? "",
      ...(attr(fc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      min: minStr ? parseInt(minStr, 10) : 1,
      max: maxStr ? parseInt(maxStr, 10) : "unbounded",
      roleRefs: roleSeq ? parseRoleSequenceRefs(roleSeq) : [],
    });
  }

  // ValueConstraint
  for (const vc of asArray(constraints["ValueConstraint"])) {
    const roleSeq = firstRoleSequence(vc);
    const rangesEl = child(vc, "ValueRanges") as Record<string, unknown> | undefined;
    const { values, ranges } = rangesEl
      ? parseValueRanges(rangesEl)
      : { values: [], ranges: [] };
    result.push({
      type: "value_constraint",
      id: asNormaId(attr(vc, "id") ?? ""),
      name: attr(vc, "Name") ?? "",
      ...(attr(vc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      roleRefs: roleSeq ? parseRoleSequenceRefs(roleSeq) : [],
      values,
      ...(ranges.length > 0 ? { ranges } : {}),
    });
  }

  // SubsetConstraint
  for (const sc of asArray(constraints["SubsetConstraint"])) {
    const { sequences, joinPaths } = parseRoleSequencesWithJoins(sc);
    result.push({
      type: "subset",
      id: asNormaId(attr(sc, "id") ?? ""),
      name: attr(sc, "Name") ?? "",
      ...(attr(sc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      subsetRoleRefs: sequences[0] ?? [],
      supersetRoleRefs: sequences[1] ?? [],
      ...(joinPaths[0] ? { subsetJoinPath: joinPaths[0] } : {}),
      ...(joinPaths[1] ? { supersetJoinPath: joinPaths[1] } : {}),
    });
  }

  // ExclusionConstraint
  for (const ec of asArray(constraints["ExclusionConstraint"])) {
    const { sequences, joinPaths } = parseRoleSequencesWithJoins(ec);
    const xorMandatory = child(ec, "ExclusiveOrMandatoryConstraint") as
      | Record<string, unknown>
      | undefined;
    result.push({
      type: "exclusion",
      id: asNormaId(attr(ec, "id") ?? ""),
      name: attr(ec, "Name") ?? "",
      ...(attr(ec, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      roleSequences: sequences,
      ...(joinPaths.some(Boolean) ? { joinPaths } : {}),
      ...(xorMandatory && attr(xorMandatory, "ref")
        ? { exclusiveOrMandatoryRef: asNormaId(attr(xorMandatory, "ref") ?? "") }
        : {}),
    });
  }

  // ValueComparisonConstraint
  for (const vcc of asArray(constraints["ValueComparisonConstraint"])) {
    const roleSeq = firstRoleSequence(vcc);
    result.push({
      type: "value_comparison",
      id: asNormaId(attr(vcc, "id") ?? ""),
      name: attr(vcc, "Name") ?? "",
      ...(attr(vcc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      operator: parseValueComparisonOperator(attr(vcc, "Operator")),
      roleRefs: roleSeq ? parseRoleSequenceRefs(roleSeq) : [],
    });
  }

  // EqualityConstraint
  for (const eq of asArray(constraints["EqualityConstraint"])) {
    const { sequences, joinPaths } = parseRoleSequencesWithJoins(eq);
    result.push({
      type: "equality",
      id: asNormaId(attr(eq, "id") ?? ""),
      name: attr(eq, "Name") ?? "",
      ...(attr(eq, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      roleSequences: sequences,
      ...(joinPaths.some(Boolean) ? { joinPaths } : {}),
    });
  }

  // RingConstraint
  for (const rc of asArray(constraints["RingConstraint"])) {
    const roleSeq = firstRoleSequence(rc);
    const ringTypeStr = attr(rc, "Type") ?? attr(rc, "RingType") ?? "";
    const joinPath = roleSeq ? parseJoinRule(roleSeq) : undefined;
    const unreadableJoin = !joinPath && roleSeq !== undefined
      && child(roleSeq, "JoinRule") !== undefined;
    result.push({
      type: "ring",
      id: asNormaId(attr(rc, "id") ?? ""),
      name: attr(rc, "Name") ?? "",
      ...(attr(rc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
      ringType: normalizeRingType(ringTypeStr),
      roleRefs: roleSeq ? parseRoleSequenceRefs(roleSeq) : [],
      ...(joinPath ? { joinPath } : {}),
      ...(unreadableJoin ? { unreadableJoin: true as const } : {}),
    });
  }

  return result;
}

function parseRoleSequencesWithJoins(
  el: Record<string, unknown>,
): { sequences: NormaId[][]; joinPaths: (NormaJoinPath | undefined)[]; } {
  // NORMA wraps multi-role-sequence constraints in <RoleSequences>
  // (e.g. SubsetConstraint, ExclusionConstraint, EqualityConstraint).
  // Simpler constraints (Uniqueness, Mandatory) use <RoleSequence> directly.
  const wrapper = child(el, "RoleSequences") as Record<string, unknown> | undefined;
  const seqParent = wrapper ?? el;

  const sequences: NormaId[][] = [];
  const joinPaths: (NormaJoinPath | undefined)[] = [];
  for (const seq of asArray(seqParent["RoleSequence"])) {
    sequences.push(asArray(seq["Role"]).map((r) => asNormaId(attr(r, "ref") ?? "")));
    joinPaths.push(parseJoinRule(seq));
  }
  return { sequences, joinPaths };
}

// ---- Join Path Parsing ----

/**
 * Parse a role sequence's JoinRule into a NormaJoinPath, when present.
 *
 * The expected shape mirrors NORMA's RolePathOwner apparatus for a
 * constraint role sequence: a JoinPath carrying a role path (root object
 * type + purpose-tagged pathed roles) and a projection mapping each
 * constraint role onto the pathed role it projects from. The parser is
 * lenient about optional wrapper elements; anything it cannot recognize
 * yields undefined and the constraint falls back to its flat mapping.
 */
function parseJoinRule(
  seq: Record<string, unknown>,
): NormaJoinPath | undefined {
  const joinRule = child(seq, "JoinRule") as Record<string, unknown> | undefined;
  if (!joinRule) return undefined;
  const joinPath = (child(joinRule, "JoinPath") ?? joinRule) as Record<string, unknown>;

  // The role path may sit under a PathComponents wrapper and be tagged
  // RolePath or LeadRolePath.
  const components = (child(joinPath, "PathComponents") ?? joinPath) as Record<string, unknown>;
  const rolePath = (child(components, "RolePath") ?? child(components, "LeadRolePath")) as
    | Record<string, unknown>
    | undefined;
  if (!rolePath) return undefined;

  const rootEl = child(rolePath, "RootObjectType") as Record<string, unknown> | undefined;
  if (!rootEl) return undefined;

  const pathedWrapper = (child(rolePath, "PathedRoles") ?? rolePath) as Record<string, unknown>;
  const pathedRoles: NormaPathedRole[] = asArray(pathedWrapper["PathedRole"]).map((pr) => ({
    id: asNormaId(attr(pr, "id") ?? ""),
    roleRef: asNormaId(attr(pr, "ref") ?? ""),
    purpose: parsePathedRolePurpose(attr(pr, "Purpose")),
  }));
  if (pathedRoles.length === 0) return undefined;

  return {
    id: asNormaId(attr(joinPath, "id") ?? ""),
    rolePath: {
      id: asNormaId(attr(rolePath, "id") ?? ""),
      rootObjectTypeRef: asNormaId(attr(rootEl, "ref") ?? ""),
      pathedRoles,
    },
    projections: parseJoinProjections(joinPath),
  };
}

function parsePathedRolePurpose(raw: string | undefined): NormaPathedRolePurpose {
  switch (raw) {
    case "PostInnerJoin":
      return "PostInnerJoin";
    case "SameFactType":
      return "SameFactType";
    default:
      return "None";
  }
}

function parseJoinProjections(
  joinPath: Record<string, unknown>,
): NormaJoinProjection[] {
  const wrapper = child(joinPath, "JoinPathProjections") as Record<string, unknown> | undefined;
  if (!wrapper) return [];

  const projections: NormaJoinProjection[] = [];
  for (const proj of asArray(wrapper["JoinPathProjection"])) {
    for (const crp of asArray(proj["ConstraintRoleProjection"])) {
      const source = child(crp, "ProjectedFromPathedRole") as Record<string, unknown> | undefined;
      projections.push({
        constraintRoleRef: asNormaId(attr(crp, "ref") ?? ""),
        pathedRoleRef: source ? asNormaId(attr(source, "ref") ?? "") : asNormaId(""),
      });
    }
  }
  return projections;
}

// ---- Data Type Parsing ----

/**
 * Known NORMA data type tag suffixes. The parser scans the DataTypes
 * section for any child element whose tag ends with "DataType" and
 * derives a kind string from the tag name.
 */
const knownDataTypeTags = [
  "FixedLengthTextDataType",
  "VariableLengthTextDataType",
  "LargeLengthTextDataType",
  "AutoCounterNumericDataType",
  "SignedIntegerNumericDataType",
  "UnsignedIntegerNumericDataType",
  "FloatingPointNumericDataType",
  "DecimalNumericDataType",
  "MoneyNumericDataType",
  "DateTemporalDataType",
  "DateAndTimeTemporalDataType",
  "TimeTemporalDataType",
  "TrueOrFalseLogicalDataType",
  "YesOrNoLogicalDataType",
  "RowIdOtherDataType",
  "OleObjectRawDataDataType",
  "PictureRawDataDataType",
  "AutoTimestampTemporalDataType",
  "UnsignedTinyIntegerNumericDataType",
  "UnsignedSmallIntegerNumericDataType",
  "SignedSmallIntegerNumericDataType",
  "SignedLargeIntegerNumericDataType",
  "UnsignedLargeIntegerNumericDataType",
  "DoublePrecisionFloatingPointNumericDataType",
  "SinglePrecisionFloatingPointNumericDataType",
];

/**
 * Derive a normalized kind string from a NORMA DataType tag name.
 * "VariableLengthTextDataType" -> "variable_length_text"
 */
function dataTypeTagToKind(tag: string): string {
  return tag
    .replace(/DataType$/, "")
    .replace(/([A-Z])/g, "_$1")
    .toLowerCase()
    .replace(/^_/, "")
    .replace(/_+/g, "_");
}

/**
 * CardinalityRestriction > {constraintTag} > Ranges > CardinalityRange
 * (From required, To omitted for an unbounded range). The inner tag is
 * CardinalityConstraint on object types and UnaryRoleCardinalityConstraint
 * on roles; the nesting is otherwise identical.
 */
function parseCardinalityRestriction(
  el: Record<string, unknown>,
  constraintTag = "CardinalityConstraint",
): NormaCardinality | undefined {
  const restriction = child(el, "CardinalityRestriction") as Record<string, unknown> | undefined;
  if (!restriction) return undefined;
  const cc = child(restriction, constraintTag) as Record<string, unknown> | undefined;
  if (!cc) return undefined;
  const rangesEl = child(cc, "Ranges") as Record<string, unknown> | undefined;
  const ranges: NormaCardinalityRange[] = asArray(rangesEl?.["CardinalityRange"]).map((r) => {
    const fromStr = attr(r, "From");
    const toStr = attr(r, "To");
    return {
      from: fromStr ? parseInt(fromStr, 10) : 0,
      ...(toStr !== undefined ? { to: parseInt(toStr, 10) } : {}),
    };
  });
  if (ranges.length === 0) return undefined;
  return {
    id: asNormaId(attr(cc, "id") ?? ""),
    ranges,
    ...(attr(cc, "Modality") === "Deontic" ? { modality: "deontic" as const } : {}),
  };
}

/**
 * DerivationRule with DerivationCompleteness / DerivationStorage attributes
 * and the informal rule body in InformalRule > DerivationNote > Body.
 */
function parseDerivationRule(
  ft: Record<string, unknown>,
): NormaDerivationRule | undefined {
  const rule = child(ft, "DerivationRule") as Record<string, unknown> | undefined;
  if (!rule) return undefined;
  const informal = child(rule, "InformalRule") as Record<string, unknown> | undefined;
  const note = informal
    ? (child(informal, "DerivationNote") as Record<string, unknown> | undefined)
    : undefined;
  const body = note?.["Body"];
  if (typeof body !== "string" || body.length === 0) return undefined;

  const completeness = attr(rule, "DerivationCompleteness");
  const storage = attr(rule, "DerivationStorage");
  return {
    id: asNormaId(attr(rule, "id") ?? ""),
    ...(completeness === "FullyDerived" || completeness === "PartiallyDerived"
      ? { completeness }
      : {}),
    ...(storage === "NotStored" || storage === "Stored" ? { storage } : {}),
    noteId: note ? asNormaId(attr(note, "id") ?? "") : asNormaId(""),
    noteBody: body,
  };
}

/**
 * ORMDiagram sections: siblings of ORMModel under the ORM2 root (the
 * ormDiagram namespace prefix is removed by the parser). Only positioned
 * object-type and fact-type shapes are read; NORMA recomputes connectors.
 */
function parseDiagrams(root: Record<string, unknown>): NormaDiagram[] {
  return asArray(root["ORMDiagram"]).map((d) => {
    const shapesEl = child(d, "Shapes") as Record<string, unknown> | undefined;
    const shapes: NormaShape[] = [];
    if (shapesEl) {
      collectShapes(shapesEl, "ObjectTypeShape", "object_type", shapes);
      collectShapes(shapesEl, "FactTypeShape", "fact_type", shapes);
    }
    return {
      id: asNormaId(attr(d, "id") ?? ""),
      name: attr(d, "Name") ?? "",
      shapes,
    };
  });
}

function collectShapes(
  shapesEl: Record<string, unknown>,
  tag: string,
  kind: NormaShape["kind"],
  out: NormaShape[],
): void {
  for (const shape of asArray(shapesEl[tag])) {
    const subject = child(shape, "Subject") as Record<string, unknown> | undefined;
    const boundsStr = attr(shape, "AbsoluteBounds");
    if (!subject || !boundsStr) continue;
    const parts = boundsStr.split(",").map((v) => parseFloat(v.trim()));
    if (parts.length !== 4 || parts.some((v) => Number.isNaN(v))) continue;
    out.push({
      id: asNormaId(attr(shape, "id") ?? ""),
      kind,
      subjectRef: asNormaId(attr(subject, "ref") ?? ""),
      x: parts[0]!,
      y: parts[1]!,
      width: parts[2]!,
      height: parts[3]!,
    });
  }
}

function parseDataTypes(
  section: Record<string, unknown> | undefined,
): NormaDataType[] {
  if (!section) return [];
  const result: NormaDataType[] = [];

  // Iterate over known data type tags. Each tag may appear once
  // (not in arrayTags) as a single element or not at all.
  for (const tag of knownDataTypeTags) {
    const el = section[tag];
    if (el == null) continue;
    // Could be a single object or array if multiple of same type.
    const elements = Array.isArray(el)
      ? (el as Record<string, unknown>[])
      : [el as Record<string, unknown>];
    for (const dt of elements) {
      const id = attr(dt, "id");
      if (id) {
        result.push({ id: asNormaId(id), kind: dataTypeTagToKind(tag) });
      }
    }
  }

  return result;
}

function normalizeRingType(raw: string): NormaRingType {
  const lower = raw.toLowerCase().replace(/[_\s]/g, "");
  const map: Record<string, NormaRingType> = {
    irreflexive: "irreflexive",
    asymmetric: "asymmetric",
    antisymmetric: "antisymmetric",
    intransitive: "intransitive",
    acyclic: "acyclic",
    symmetric: "symmetric",
    transitive: "transitive",
    purelyreflexive: "purely_reflexive",
  };
  const ringType = map[lower];
  if (ringType === undefined) {
    // Reject rather than coerce: silently rewriting an unrecognized
    // ring type to "irreflexive" changed the model's semantics with
    // nothing reporting it (barwise-869). The import format wraps
    // this into a NormaImportError.
    throw new Error(
      `Unrecognized ring constraint type "${raw}" in NORMA document`
        + ` (expected one of: ${Object.keys(map).join(", ")}).`,
    );
  }
  return ringType;
}
