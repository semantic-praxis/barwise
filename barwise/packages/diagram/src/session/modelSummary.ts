/**
 * Serialized model summary for diagram front ends.
 *
 * The webview renders a self-contained model tree and a detail
 * inspector (diagram-ui-modernization, Phase 2) but must not hold the
 * `OrmModel` itself -- the presentation contract carries plain data
 * only. This builder derives the summary the tree and inspector need:
 * object types with the fact types they play in, fact types with
 * display-ready readings and constraint labels, subtype links, and the
 * constraints that touch no fact type.
 * Pure and deterministic; order follows model declaration order.
 */
import {
  dataTypeOf,
  expandReading,
  type OrmModel,
  referenceModeOf,
  roleIdsOf,
  subtypeFactIdsOf,
  subtypeFactRef,
} from "@barwise/core";

export interface SummaryRole {
  readonly id: string;
  readonly name: string;
  readonly playerId: string;
  readonly playerName: string;
}

export interface SummaryConstraint {
  /** Traceability id; optional on the underlying constraint. */
  readonly id?: string;
  /** The constraint's type tag, e.g. "internal_uniqueness". */
  readonly type: string;
}

/**
 * A constraint across fact types none of whose roles resolves to a fact
 * type (`constraintsTouchingNone`). It is in no fact type's list, so the
 * summary carries it on its own, as the sidebar lists it under Unattached
 * Constraints (barwise-f2r).
 */
export interface SummaryUnattachedConstraint extends SummaryConstraint {
  /**
   * The role ids and subtype fact ids it names, none of which resolves to
   * a fact type: what the sidebar describes it by, since a 2.0 file
   * usually gives such a constraint no id of its own (barwise-7jq).
   */
  readonly references: readonly string[];
}

export interface SummaryFactType {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly SummaryRole[];
  /** Reading templates with player names substituted for placeholders. */
  readonly readings: readonly string[];
  readonly constraints: readonly SummaryConstraint[];
}

export interface SummaryObjectType {
  readonly id: string;
  readonly name: string;
  readonly kind: "entity" | "value";
  readonly referenceMode?: string;
  /** Data type label for value types, e.g. "text(50)". */
  readonly dataType?: string;
  readonly aliases?: readonly string[];
  /** Ids of the fact types this object type plays a role in. */
  readonly factTypeIds: readonly string[];
}

export interface SummarySubtype {
  readonly id: string;
  readonly subtypeId: string;
  readonly subtypeName: string;
  readonly supertypeId: string;
  readonly supertypeName: string;
  readonly providesIdentification: boolean;
}

export interface ModelSummary {
  readonly objectTypes: readonly SummaryObjectType[];
  readonly factTypes: readonly SummaryFactType[];
  readonly subtypes: readonly SummarySubtype[];
  readonly unattachedConstraints: readonly SummaryUnattachedConstraint[];
}

function dataTypeLabel(model: OrmModel, objectTypeId: string): string | undefined {
  const ot = model.getObjectType(objectTypeId);
  const dt = ot ? dataTypeOf(ot) : undefined;
  if (!dt) return undefined;
  const { name, length, scale } = dt;
  if (length !== undefined && scale !== undefined) return `${name}(${length},${scale})`;
  if (length !== undefined) return `${name}(${length})`;
  return name;
}

/** Derive the serializable model summary a diagram front end renders. */
export function buildModelSummary(model: OrmModel): ModelSummary {
  const playedIn = new Map<string, string[]>();
  for (const ft of model.factTypes) {
    for (const playerId of new Set(ft.roles.map((r) => r.playerId))) {
      let list = playedIn.get(playerId);
      if (!list) {
        list = [];
        playedIn.set(playerId, list);
      }
      list.push(ft.id);
    }
  }

  const objectTypes: SummaryObjectType[] = model.objectTypes.map((ot) => ({
    id: ot.id,
    name: ot.name,
    kind: ot.kind,
    ...(referenceModeOf(ot) !== undefined && { referenceMode: referenceModeOf(ot) }),
    ...(dataTypeLabel(model, ot.id) !== undefined && { dataType: dataTypeLabel(model, ot.id) }),
    ...(ot.aliases.length > 0 && { aliases: ot.aliases }),
    factTypeIds: playedIn.get(ot.id) ?? [],
  }));

  const factTypes: SummaryFactType[] = model.factTypes.map((ft) => {
    const playerNames = ft.roles.map((r) => model.getObjectType(r.playerId)?.name ?? r.playerId);
    return {
      id: ft.id,
      name: ft.name,
      roles: ft.roles.map((r, i) => ({
        id: r.id,
        name: r.name,
        playerId: r.playerId,
        playerName: playerNames[i]!,
      })),
      readings: ft.readings.map((reading) => expandReading(reading.template, playerNames)),
      // Every constraint that applies to the fact type, as the sidebar and
      // describe list them: a constraint across fact types under each
      // fact type it spans, not under the one a 2.0 file nests it in.
      constraints: model.constraintsTouching(ft.id).map((c) => ({
        ...(c.id !== undefined && { id: c.id }),
        type: c.type,
      })),
    };
  });

  const subtypes: SummarySubtype[] = model.subtypeFacts.map((sf) => ({
    id: subtypeFactRef(sf),
    subtypeId: sf.subtypeId,
    subtypeName: model.getObjectType(sf.subtypeId)?.name ?? sf.subtypeId,
    supertypeId: sf.supertypeId,
    supertypeName: model.getObjectType(sf.supertypeId)?.name ?? sf.supertypeId,
    providesIdentification: sf.providesIdentification,
  }));

  const unattachedConstraints: SummaryUnattachedConstraint[] = model
    .constraintsTouchingNone()
    .map((c) => ({
      ...(c.id !== undefined && { id: c.id }),
      type: c.type,
      references: [...new Set([...roleIdsOf(c), ...subtypeFactIdsOf(c)])],
    }));

  return { objectTypes, factTypes, subtypes, unattachedConstraints };
}
