/**
 * Relational mapper (Rmap).
 *
 * Transforms an ORM conceptual model into a relational schema using
 * standard ORM-to-relational mapping algorithms.
 *
 * Mapping rules:
 * 1. Each independent entity type becomes a table with its reference mode as PK.
 * 2. Binary fact type with single-role uniqueness: FK on the uniqueness side's
 *    table pointing to the other side.
 * 3. Binary fact type with spanning uniqueness (both roles unique): separate
 *    table unless one side is mandatory (then FK absorbed into that side).
 * 4. Unary fact type: boolean column on the player's table.
 * 5. Ternary+ fact types: associative table with composite PK.
 * 6. Value types used as reference modes become PK column types.
 * 7. Value types in non-identifying roles become column types.
 * 8. Subtype facts with identification: subtype table's PK is a FK to the
 *    supertype table (shared PK pattern).
 * 9. Objectified fact types: the objectified entity's table absorbs the
 *    underlying fact type's roles -- an entity role as FK columns, a value
 *    role as a column of its own -- and its PK becomes the columns of the
 *    fact type's preferred (else first) internal uniqueness, else of every
 *    role: the key an associative table for it would have. A fact type
 *    with no entity role is not absorbed; the entity keeps its own key.
 */

import type { FactType } from "../model/FactType.js";
import {
  identificationOrder,
  identifyingFactTypes,
  type IdentifyingUniqueness,
  type PreferredIdentifiers,
  preferredIdentifiers,
  preferredIdentifyingBinary,
} from "../model/identification.js";
import type { ObjectifiedFactType } from "../model/ObjectifiedFactType.js";
import {
  type DataTypeDef,
  type EntityType,
  isEntityType,
  type ObjectType,
  type ValueType,
} from "../model/ObjectType.js";
import type { OrmModel } from "../model/OrmModel.js";
import type { PreferredIdentifierStrategy } from "../model/OrmProject.js";
import type { SubtypeFact } from "../model/SubtypeFact.js";
import { freeColumnName, toSnake } from "./columnNames.js";
import type {
  Column,
  ForeignKey,
  PrimaryKey,
  RelationalSchema,
  Table,
} from "./RelationalSchema.js";
import { withSurrogateKeys } from "./surrogateKeys.js";

/**
 * Options for relational mapping.
 */
export interface RelationalMapperOptions {
  /**
   * Default data type strategy for entity primary key columns when no
   * explicit preferred identifier value type is declared.
   *
   * - "integer" -- PK columns default to INTEGER.
   * - "uuid"    -- PK columns default to UUID.
   * - undefined -- falls back to TEXT (legacy behavior).
   */
  readonly preferredIdentifierStrategy?: PreferredIdentifierStrategy;
  /**
   * Give every table keyed on several columns a generated key, and make
   * every reference to one a single column: a warehouse export's physical
   * choice, applied last (`withSurrogateKeys`, surrogate-key-export.spec.md).
   */
  readonly surrogateKeys?: boolean;
}

/**
 * Whether the table of the entity that objectifies this fact type is keyed
 * on the fact type's roles: when an entity plays one of them, so the key
 * is a reference the table absorbs. Otherwise the entity keeps its own
 * reference-mode column. The DDL importer asks the same question of a
 * table it reads back (objectified-key-identifier.spec.md, barwise-i3r),
 * so it is one function both call.
 */
export function objectificationGivesKey(factTypeId: string, model: OrmModel): boolean {
  const factType = model.getFactType(factTypeId);
  return factType !== undefined
    && factType.roles.some((role) => model.getObjectType(role.playerId)?.kind === "entity");
}

export class RelationalMapper {
  /**
   * Map an ORM model to a relational schema.
   */
  map(model: OrmModel, options?: RelationalMapperOptions): RelationalSchema {
    const strategy = options?.preferredIdentifierStrategy;
    const associativeTables: MutableTable[] = [];
    const settling = new Map<string, SettlingTable>();

    const objectifiedByType = new Map<string, ObjectifiedFactType>();
    for (const oft of model.objectifiedFactTypes) objectifiedByType.set(oft.objectTypeId, oft);

    // An identification cycle has no settlement order. WS1's structural
    // rule rejects such a model, but `map` must stay total for one that
    // reached here unvalidated, so it falls back to declaration order and
    // gives every entity its reference-mode key -- what the mapper did
    // before it had phases. The output is best-effort; the diagnostic is
    // where the answer lives.
    const identifiers = preferredIdentifiers(model);
    const settlement = identificationOrder(model, identifiers);
    const settleable = "order" in settlement;
    const order = settleable
      ? settlement.order
      : model.objectTypes.filter((ot) => ot.kind === "entity").map((ot) => ot.id);

    // A fact type that has become somebody's primary key in phase 0.
    // Phase 2 must not map it again: that is the second column
    // barwise-967 was about, and the mechanism is the one
    // `objectifiedFactTypeIds` already uses for a fact type an
    // objectification consumed.
    const identifyingFactTypeIds = new Set<string>();

    // Phase 0: one table per entity type, carrying its identifying key
    // unless phase 1 is going to replace that key anyway.
    for (const ot of model.objectTypes) {
      if (!isEntityType(ot)) continue;

      // An objectified entity is identified by the fact type it
      // objectifies, so a reference-mode column would end up neither key
      // nor reference (mapper-key-settlement.spec.md, resolved decision).
      // It is still created when absorption cannot produce a key -- a
      // fact type over value types alone absorbs nothing -- because a
      // table with no key at all is worse than a redundant column.
      const absorbing = settleable && this.absorbsAKey(objectifiedByType.get(ot.id), model);
      // An external identifier keys the table on its far roles, which phase
      // 1 settles once every entity among them has its own key. Like an
      // absorbing objectification, it takes no phase-0 column, and with
      // the preferred identifier the authority, no reference-mode column
      // either (external-preferred-identifier.spec.md, Open decision 2).
      // An objectification it shares the entity with wins, as it wins over
      // an identifying subtype fact below.
      const external = settleable && !absorbing
        ? externalIdentifier(identifiers, ot.id, model)
        : undefined;
      if (external) {
        for (const ft of identifyingFactTypes(external)) identifyingFactTypeIds.add(ft.id);
        settling.set(ot.id, {
          name: toSnake(ot.name),
          columns: [],
          primaryKey: { columnNames: [] },
          foreignKeys: [],
          sourceElementId: ot.id,
        });
        continue;
      }

      // The preferred identifying binary IS the identification; a
      // reference mode is shorthand for one. Where a model states both,
      // the preferred identifier is the authority and the reference mode
      // is the guess `completenessWarnings` exists to prevent, so the
      // key is named and typed from the value type that identifies the
      // entity. An entity that absorbs an objectification takes no
      // phase-0 column at all, so its binary is not spent and phase 2
      // maps it as an ordinary column.
      const preferred = preferredIdentifyingBinary(model, ot, identifiers);
      // No fallback behind `ot.referenceMode`. There used to be one -- a
      // snake-cased "<name>_id" default for an entity type with no
      // reference mode -- for a state the constructor already refused, so
      // it was unreachable and no reader could tell. It is the fourth
      // evidenced site in core-branching-load.spec.md, and what makes it
      // provably gone is the narrowing above: `ot` is an `EntityType`
      // here, whose `referenceMode` is a `string`.
      const pkColName = preferred ? toSnake(preferred.valuePlayer.name) : ot.referenceMode;
      // A reference mode whose value type a binary names types the key
      // from that binary, so the binary is spent the same way a
      // preferred one is: mapped again in phase 2 it was a second copy
      // of the key, `has_employee_id_employee_id` beside `employee_id`
      // (barwise-1074).
      const refKey = preferred ? undefined : referenceModeKey(ot, model);
      const { sourceRoleId, ...pkType } = preferred
        ? {
          ...keyTypeOf(preferred.valuePlayer.dataType, strategy),
          sourceRoleId: preferred.entityRole.id,
        }
        : referenceModePkType(ot, refKey, strategy);
      const keyFactType = preferred?.factType ?? refKey?.factType;
      if (keyFactType && !absorbing) identifyingFactTypeIds.add(keyFactType.id);

      settling.set(ot.id, {
        name: toSnake(ot.name),
        columns: absorbing ? [] : [{
          name: pkColName,
          ...pkType,
          nullable: false,
          sourceRoleId,
        }],
        primaryKey: { columnNames: absorbing ? [] : [pkColName] },
        foreignKeys: [],
        sourceElementId: ot.id,
      });
    }

    // Phase 1: settle every key, dependencies first, so that nothing in
    // phase 2 can read a key that is still going to change.
    const identifyingSubtypeFacts = new Map<string, SubtypeFact>();
    for (const sf of model.subtypeFacts) {
      if (sf.providesIdentification && !identifyingSubtypeFacts.has(sf.subtypeId)) {
        identifyingSubtypeFacts.set(sf.subtypeId, sf);
      }
    }

    const settledBySubtypeFact = new Set<SubtypeFact>();
    for (const entityId of order) {
      const oft = objectifiedByType.get(entityId);
      if (settleable && this.absorbsAKey(oft, model)) {
        this.settleObjectifiedKey(oft!, model, settling, identifiers);
        // An entity that both objectifies a fact type and is an
        // identified subtype declares its identity twice. Objectification
        // wins, being the more specific statement, and the subtype fact
        // becomes an ordinary foreign key in phase 2. That is what fixes
        // barwise-965: the subtype arm's shared key starts from the
        // subtype's own key, and dual identification was the only way for
        // that key to be composite by the time it ran.
        continue;
      }
      const external = settleable ? externalIdentifier(identifiers, entityId, model) : undefined;
      if (external) {
        this.settleExternalKey(external, model, settling, strategy);
        continue;
      }
      const sf = identifyingSubtypeFacts.get(entityId);
      if (sf) {
        this.settleSubtypeKey(sf, settling);
        settledBySubtypeFact.add(sf);
      }
    }

    // Phase 2: every key is final, so a foreign key built here names one
    // that will not move under it.
    const entityTables = new Map<string, MutableTable>(settling);

    const objectifiedFactTypeIds = new Set(
      model.objectifiedFactTypes.map((oft) => oft.factTypeId),
    );

    for (const ft of model.factTypes) {
      if (objectifiedFactTypeIds.has(ft.id)) continue;
      if (identifyingFactTypeIds.has(ft.id)) continue;

      if (ft.arity === 1) {
        this.mapUnaryFactType(ft, model, entityTables);
      } else if (ft.arity === 2) {
        this.mapBinaryFactType(ft, model, entityTables, associativeTables, identifiers);
      } else {
        this.mapNaryFactType(ft, model, entityTables, associativeTables, identifiers);
      }
    }

    for (const sf of model.subtypeFacts) {
      if (settledBySubtypeFact.has(sf)) continue;
      this.addSubtypeForeignKey(sf, entityTables);
    }

    const allTables: Table[] = [...entityTables.values(), ...associativeTables].map(
      (t) => freezeTable(t),
    );

    const schema = { tables: allTables, sourceModelId: model.name };
    return options?.surrogateKeys ? withSurrogateKeys(schema) : schema;
  }

  /**
   * Whether absorbing this objectification would yield a key at all.
   * A fact type over value types alone contributes no foreign key
   * columns, so there would be nothing for the key to be.
   */
  private absorbsAKey(oft: ObjectifiedFactType | undefined, model: OrmModel): boolean {
    return oft !== undefined && objectificationGivesKey(oft.factTypeId, model);
  }

  /**
   * Unary fact type: add a boolean column to the player's table.
   */
  private mapUnaryFactType(
    ft: FactType,
    _model: OrmModel,
    entityTables: Map<string, MutableTable>,
  ): void {
    const role = ft.roles[0]!;
    const table = entityTables.get(role.playerId);
    if (!table) return;

    pushColumn(table.columns, {
      name: toSnake(ft.name),
      dataType: "BOOLEAN",
      dataTypeDefaulted: false,
      nullable: true,
      sourceRoleId: role.id,
    });
  }

  /**
   * Binary fact type mapping.
   */
  private mapBinaryFactType(
    ft: FactType,
    model: OrmModel,
    entityTables: Map<string, MutableTable>,
    associativeTables: MutableTable[],
    identifiers: PreferredIdentifiers,
  ): void {
    const role1 = ft.roles[0]!;
    const role2 = ft.roles[1]!;
    const player1 = model.getObjectType(role1.playerId);
    const player2 = model.getObjectType(role2.playerId);

    const uniqueness = this.analyzeUniqueness(ft);
    const mandatory = this.analyzeMandatory(ft);

    // Both players are value types: skip (value types don't get their own tables).
    if (player1?.kind === "value" && player2?.kind === "value") return;

    // One player is a value type: add a column to the entity type's table.
    if (player1?.kind === "value" || player2?.kind === "value") {
      this.mapValueTypeColumn(ft, model, entityTables);
      return;
    }

    if (uniqueness.role1Only) {
      // Uniqueness on role1: each player1 instance maps to at most one player2.
      // FK from table1 -> table2.
      this.addForeignKey(
        role1.playerId,
        role2.playerId,
        ft,
        role1.id,
        mandatory.role1,
        entityTables,
        uniqueness.role1Constraint?.id,
      );
    } else if (uniqueness.role2Only) {
      // Uniqueness on role2: FK from table2 -> table1.
      this.addForeignKey(
        role2.playerId,
        role1.playerId,
        ft,
        role2.id,
        mandatory.role2,
        entityTables,
        uniqueness.role2Constraint?.id,
      );
    } else if (uniqueness.both) {
      // Both roles unique (1:1). If one side is mandatory, absorb into that side.
      if (mandatory.role1 && !mandatory.role2) {
        this.addForeignKey(
          role1.playerId,
          role2.playerId,
          ft,
          role1.id,
          true,
          entityTables,
          uniqueness.role1Constraint?.id,
        );
      } else if (mandatory.role2 && !mandatory.role1) {
        this.addForeignKey(
          role2.playerId,
          role1.playerId,
          ft,
          role2.id,
          true,
          entityTables,
          uniqueness.role2Constraint?.id,
        );
      } else {
        // Neither or both mandatory: separate associative table.
        this.createAssociativeTable(ft, model, entityTables, associativeTables, identifiers);
      }
    } else {
      // No uniqueness (spanning or none): associative table.
      this.createAssociativeTable(ft, model, entityTables, associativeTables, identifiers);
    }
  }

  /**
   * Ternary+ fact type: always create an associative table.
   */
  private mapNaryFactType(
    ft: FactType,
    model: OrmModel,
    entityTables: Map<string, MutableTable>,
    associativeTables: MutableTable[],
    identifiers: PreferredIdentifiers,
  ): void {
    this.createAssociativeTable(ft, model, entityTables, associativeTables, identifiers);
  }

  /**
   * When one side of a binary fact type is a value type, add a column
   * to the entity type's table instead of creating a FK.
   */
  private mapValueTypeColumn(
    ft: FactType,
    model: OrmModel,
    entityTables: Map<string, MutableTable>,
  ): void {
    const role1 = ft.roles[0]!;
    const role2 = ft.roles[1]!;
    const player1 = model.getObjectType(role1.playerId);
    const player2 = model.getObjectType(role2.playerId);

    const mandatory = this.analyzeMandatory(ft);

    let entityRole: typeof role1;
    let valuePlayer: ObjectType;
    let isMandatory: boolean;

    if (player1?.kind === "value" && player2?.kind === "entity") {
      entityRole = role2;
      valuePlayer = player1;
      isMandatory = mandatory.role2;
    } else if (player2?.kind === "value" && player1?.kind === "entity") {
      entityRole = role1;
      valuePlayer = player2;
      isMandatory = mandatory.role1;
    } else {
      return;
    }

    const table = entityTables.get(entityRole.playerId);
    if (!table) return;

    pushColumn(table.columns, {
      name: toSnake(valuePlayer.name),
      ...sqlTypeOf(valuePlayer.dataType),
      nullable: !isMandatory,
      sourceRoleId: entityRole.id,
      defaultValue: valuePlayer.defaultValue,
      // The entity-side role name, for a value type whose name a column
      // of this table already has: "Patient has MedicalRecordNumber"
      // beside a medical_record_number column gives
      // has_medical_record_number rather than a doubled mouthful. Two
      // fact types can share a role name, and the numeric tail in
      // pushColumn covers that. The binary that typed the key never gets
      // here (barwise-1074), so this is not how a key avoids its own name.
    }, `${toSnake(entityRole.name)}_${toSnake(valuePlayer.name)}`);
  }

  /**
   * Add a FK column to the source table pointing to the target table.
   */
  private addForeignKey(
    sourceEntityId: string,
    targetEntityId: string,
    ft: FactType,
    sourceRoleId: string,
    isMandatory: boolean,
    entityTables: Map<string, MutableTable>,
    sourceConstraintId?: string,
  ): void {
    const sourceTable = entityTables.get(sourceEntityId);
    const targetTable = entityTables.get(targetEntityId);
    if (!sourceTable || !targetTable) return;

    const colNames = this.appendForeignKeyColumns(
      sourceTable.columns,
      targetTable,
      !isMandatory,
      sourceRoleId,
      (pkColName) => `fk_${pkColName}`,
    );

    sourceTable.foreignKeys.push({
      columnNames: colNames,
      referencedTable: targetTable.name,
      referencedColumns: [...targetTable.primaryKey.columnNames],
      sourceConstraintId,
    });
  }

  /**
   * Add one column per column of the target table's primary key to
   * `sourceColumns`, disambiguated against its existing names, and
   * return the new columns' names in the same order as the target's
   * PK. A target with a composite PK (an objectified entity whose PK
   * is the composite of its underlying fact type's role columns)
   * yields one column per PK part, so the FK the caller builds from
   * the returned names can reference every part instead of silently
   * truncating to the first (barwise-931).
   */
  private appendForeignKeyColumns(
    sourceColumns: Column[],
    targetTable: MutableTable,
    nullable: boolean,
    sourceRoleId: string | undefined,
    disambiguate: (pkColName: string) => string,
  ): string[] {
    const localNames: string[] = [];
    for (const pkColName of targetTable.primaryKey.columnNames) {
      const pkCol = targetTable.columns.find((c) => c.name === pkColName);
      localNames.push(pushColumn(sourceColumns, {
        name: pkColName,
        ...copiedKeyType(pkCol),
        nullable,
        sourceRoleId,
      }, disambiguate(pkColName)));
    }
    return localNames;
  }

  /**
   * A whole fact type as columns of one table: each entity role a foreign
   * key to its player's table, each value role a column of its own.
   * Returns the columns each role maps to, for keying the table on the
   * fact type's uniqueness. One owner for the associative table and the
   * objectifying entity's table, because the second copy was the one that
   * never learned value roles: an objectified fact type lost every value
   * role in every relational export (barwise-c65).
   */
  private addRoleColumns(
    ft: FactType,
    model: OrmModel,
    tables: ReadonlyMap<string, MutableTable>,
    columns: Column[],
    foreignKeys: ForeignKey[],
    sourceConstraintId?: string,
  ): Map<string, string[]> {
    const roleColumns = new Map<string, string[]>();
    for (const role of ft.roles) {
      const player = model.getObjectType(role.playerId);
      if (!player) continue;

      // A value role is a column of this table. It used to be skipped, so
      // "Encounter has Diagnosis at DiagnosisRank" exported the two foreign
      // keys and no rank: the fact's value was lost in every relational
      // format (barwise-kgh).
      if (player.kind === "value") {
        const name = pushColumn(columns, {
          name: toSnake(player.name),
          ...sqlTypeOf(player.dataType),
          nullable: false,
          sourceRoleId: role.id,
          defaultValue: player.defaultValue,
        }, `${toSnake(role.name)}_${toSnake(player.name)}`);
        roleColumns.set(role.id, [name]);
        continue;
      }

      const targetTable = tables.get(player.id);
      if (!targetTable) continue;

      // Disambiguate if the same entity appears in multiple roles.
      const colNames = this.appendForeignKeyColumns(
        columns,
        targetTable,
        false,
        role.id,
        (pkColName) => `${toSnake(role.name)}_${pkColName}`,
      );
      roleColumns.set(role.id, colNames);

      foreignKeys.push({
        columnNames: colNames,
        referencedTable: targetTable.name,
        referencedColumns: [...targetTable.primaryKey.columnNames],
        ...(sourceConstraintId ? { sourceConstraintId } : {}),
      });
    }
    return roleColumns;
  }

  /**
   * Create an associative (join) table for a fact type.
   */
  private createAssociativeTable(
    ft: FactType,
    model: OrmModel,
    entityTables: Map<string, MutableTable>,
    associativeTables: MutableTable[],
    identifiers: PreferredIdentifiers,
  ): void {
    const columns: Column[] = [];
    const foreignKeys: ForeignKey[] = [];
    const roleColumns = this.addRoleColumns(ft, model, entityTables, columns, foreignKeys);

    const table: MutableTable = {
      name: toSnake(ft.name),
      columns,
      // A binary that lands here (an optional 1:1, or a many-to-many)
      // keeps its key on both roles; only an n-ary table is keyed on its
      // uniqueness constraint (PR #580 review).
      primaryKey: {
        columnNames: ft.arity > 2
          ? associativeKey(ft, identifiers, roleColumns, columns)
          : columns.map((c) => c.name),
      },
      foreignKeys,
      sourceElementId: ft.id,
    };

    associativeTables.push(table);
  }

  /**
   * Phase 1: an identified subtype's key mirrors its supertype's.
   *
   * The shared-key pattern: the subtype's own first key column doubles
   * as the first component of a foreign key to the supertype, and one
   * column is added per further supertype key column so the two keys
   * have the same arity (barwise-931).
   *
   * The subtype's own key is single-column whenever this runs. Phase 0
   * gives every entity one reference-mode column, and the only thing
   * that makes a key composite is absorbing an objectification -- which
   * `map` takes in preference to this, so an entity reaching here has
   * not absorbed one. That is what stops the first column being taken
   * and the rest silently dropped (barwise-965).
   */
  private settleSubtypeKey(
    sf: SubtypeFact,
    tables: Map<string, SettlingTable>,
  ): void {
    const subtypeTable = tables.get(sf.subtypeId);
    const supertypeTable = tables.get(sf.supertypeId);
    if (!subtypeTable || !supertypeTable) return;

    const [firstSupertypeCol, ...restSupertypeCols] = supertypeTable.primaryKey.columnNames;
    if (firstSupertypeCol === undefined) return;

    const ownKey = subtypeTable.primaryKey.columnNames;
    if (ownKey.length !== 1) return; // see the comment above: unreachable by construction

    // The subtype's own key column is also the first foreign-key column,
    // so it takes the supertype key's type: phase 0 typed it on its own,
    // and a TEXT column referencing an INTEGER key is a mismatched foreign
    // key and a false "not declared" annotation (PR #567 review).
    const ownIdx = subtypeTable.columns.findIndex((c) => c.name === ownKey[0]);
    const firstPkCol = supertypeTable.columns.find((c) => c.name === firstSupertypeCol);
    // Its own identity goes too: the column now takes the supertype's
    // value, so a subtype keyed on an auto_counter must not generate one
    // (PR #586 review).
    if (ownIdx !== -1) {
      const { identity: _ownIdentity, ...own } = subtypeTable.columns[ownIdx]!;
      subtypeTable.columns[ownIdx] = { ...own, ...copiedKeyType(firstPkCol) };
    }

    const sharedCols = [ownKey[0]!];
    for (const supertypeCol of restSupertypeCols) {
      const pkCol = supertypeTable.columns.find((c) => c.name === supertypeCol);
      sharedCols.push(pushColumn(subtypeTable.columns, {
        name: supertypeCol,
        ...copiedKeyType(pkCol),
        nullable: false,
      }, `fk_${supertypeCol}`));
    }
    subtypeTable.primaryKey = { columnNames: sharedCols };

    subtypeTable.foreignKeys.push({
      columnNames: sharedCols,
      referencedTable: supertypeTable.name,
      referencedColumns: [firstSupertypeCol, ...restSupertypeCols],
      sourceConstraintId: sf.id,
    });
  }

  /**
   * Phase 2: a subtype fact that does not identify its subtype, or one
   * whose subtype was identified by an objectification instead, becomes
   * an ordinary foreign key -- one nullable column per supertype key
   * column, added against a key that can no longer change.
   */
  private addSubtypeForeignKey(
    sf: SubtypeFact,
    entityTables: Map<string, MutableTable>,
  ): void {
    const subtypeTable = entityTables.get(sf.subtypeId);
    const supertypeTable = entityTables.get(sf.supertypeId);
    if (!subtypeTable || !supertypeTable) return;

    const colNames = this.appendForeignKeyColumns(
      subtypeTable.columns,
      supertypeTable,
      false,
      undefined,
      (pkColName) => `fk_${pkColName}`,
    );
    subtypeTable.foreignKeys.push({
      columnNames: colNames,
      referencedTable: supertypeTable.name,
      referencedColumns: [...supertypeTable.primaryKey.columnNames],
      sourceConstraintId: sf.id,
    });
  }

  /**
   * Key an externally identified entity's table on its components' far
   * roles: a value player's column, typed as an identifying value is, or
   * a foreign key to an entity player's key, which the settlement order
   * has already fixed. Each column carries the component's near role --
   * the role the entity plays, as every column of an entity table does
   * (an identifying binary's key column carries its entity role) -- so
   * the DDL router and the annotation read it as they read any other.
   */
  private settleExternalKey(
    at: Extract<IdentifyingUniqueness, { kind: "external"; }>,
    model: OrmModel,
    tables: Map<string, SettlingTable>,
    strategy: PreferredIdentifierStrategy | undefined,
  ): void {
    const table = tables.get(at.entityId);
    if (!table) return;
    const keyColumns: string[] = [];
    for (const { factType, nearRole, farRole } of at.components) {
      const player = model.getObjectType(farRole.playerId);
      if (player?.kind === "value") {
        keyColumns.push(pushColumn(table.columns, {
          name: toSnake(player.name),
          ...keyTypeOf(player.dataType, strategy),
          nullable: false,
          sourceRoleId: nearRole.id,
        }, `${toSnake(farRole.name)}_${toSnake(player.name)}`));
        continue;
      }
      const target = player && tables.get(player.id);
      if (!target) continue;
      const cols = this.appendForeignKeyColumns(
        table.columns,
        target,
        false,
        nearRole.id,
        (pkColName) => `${toSnake(farRole.name)}_${pkColName}`,
      );
      keyColumns.push(...cols);
      table.foreignKeys.push({
        columnNames: cols,
        referencedTable: target.name,
        referencedColumns: [...target.primaryKey.columnNames],
        sourceConstraintId: factType.id,
      });
    }
    table.primaryKey = { columnNames: keyColumns };
  }

  /**
   * Phase 1: an objectified entity's key is the composite of the columns
   * absorbed from its fact type's entity players.
   *
   * Each absorbed column mirrors a column of that player's key, which
   * the settlement order guarantees is already final -- so the foreign
   * key this pushes names a key that will not move under it, which is
   * the whole point of the phase split (barwise-963).
   */
  private settleObjectifiedKey(
    oft: ObjectifiedFactType,
    model: OrmModel,
    tables: Map<string, SettlingTable>,
    identifiers: PreferredIdentifiers,
  ): void {
    const entityTable = tables.get(oft.objectTypeId);
    const factType = model.getFactType(oft.factTypeId);
    if (!entityTable || !factType) return;

    const roleColumns = this.addRoleColumns(
      factType,
      model,
      tables,
      entityTable.columns,
      entityTable.foreignKeys,
      factType.id,
    );
    // Keyed on the fact type's uniqueness, as its own table would be. It
    // used to be keyed on its entity roles whatever the constraints said,
    // so C01's Admission -- unique on patient and time -- was keyed on
    // patient and facility, and C08's IntervalReading on the meter alone.
    const absorbed = [...roleColumns.values()].flat();
    if (absorbed.length > 0) {
      entityTable.primaryKey = {
        columnNames: associativeKey(
          factType,
          identifiers,
          roleColumns,
          entityTable.columns.filter((c) => absorbed.includes(c.name)),
        ),
      };
    }
  }

  private analyzeUniqueness(ft: FactType): {
    role1Only: boolean;
    role2Only: boolean;
    both: boolean;
    role1Constraint?: { readonly id: string; };
    role2Constraint?: { readonly id: string; };
  } {
    let role1Unique = false;
    let role2Unique = false;
    let role1Constraint: { readonly id: string; } | undefined;
    let role2Constraint: { readonly id: string; } | undefined;
    const role1Id = ft.roles[0]!.id;
    const role2Id = ft.roles[1]!.id;

    for (const c of ft.internalConstraints) {
      if (c.type === "internal_uniqueness") {
        if (c.roleIds.length === 1 && c.roleIds[0] === role1Id) {
          role1Unique = true;
          if (c.id) {
            role1Constraint = { id: c.id };
          }
        }
        if (c.roleIds.length === 1 && c.roleIds[0] === role2Id) {
          role2Unique = true;
          if (c.id) {
            role2Constraint = { id: c.id };
          }
        }
      }
    }

    return {
      role1Only: role1Unique && !role2Unique,
      role2Only: role2Unique && !role1Unique,
      both: role1Unique && role2Unique,
      role1Constraint,
      role2Constraint,
    };
  }

  private analyzeMandatory(ft: FactType): {
    role1: boolean;
    role2: boolean;
  } {
    let role1Mandatory = false;
    let role2Mandatory = false;
    const role1Id = ft.roles[0]!.id;
    const role2Id = ft.roles[1]!.id;

    for (const c of ft.internalConstraints) {
      if (c.type === "mandatory") {
        if (c.roleId === role1Id) role1Mandatory = true;
        if (c.roleId === role2Id) role2Mandatory = true;
      }
    }

    return { role1: role1Mandatory, role2: role2Mandatory };
  }
}

// -- Helpers --

/**
 * A table under construction. Phase 2 may append columns and foreign
 * keys; only phase 1 may set `primaryKey`, which is what `SettlingTable`
 * below expresses and this type withholds.
 *
 * Four defects came from a mutable key read before it was final
 * (barwise-931, -963, -965, and the identification cycles WS1 rejects).
 * Making the field readonly here is the guard: a future step that wants
 * to rewrite a key fails to compile rather than silently invalidating
 * every foreign key already built against it.
 */
interface MutableTable {
  name: string;
  columns: Column[];
  readonly primaryKey: PrimaryKey;
  foreignKeys: ForeignKey[];
  sourceElementId: string;
}

/** The same table during phase 1, where the key is still being decided. */
type SettlingTable = Omit<MutableTable, "primaryKey"> & { primaryKey: PrimaryKey; };

/**
 * The entity's identifier when it is external and every far player
 * resolves. One that does not -- a model that reached the mapper
 * unvalidated -- keeps the reference-mode key, rather than spending a
 * component fact type phase 1 could not map.
 */
function externalIdentifier(
  identifiers: PreferredIdentifiers,
  entityId: string,
  model: OrmModel,
): Extract<IdentifyingUniqueness, { kind: "external"; }> | undefined {
  const at = identifiers.byEntity.get(entityId);
  if (at?.kind !== "external") return undefined;
  return at.components.every((c) => model.getObjectType(c.farRole.playerId)) ? at : undefined;
}

function freezeTable(t: MutableTable): Table {
  return {
    name: t.name,
    columns: t.columns,
    primaryKey: t.primaryKey,
    foreignKeys: t.foreignKeys,
    sourceElementId: t.sourceElementId,
  };
}

/**
 * Append a column under a name no other column in the table already has,
 * and return the name it got.
 *
 * Four sites used to do this by hand and three of them got it wrong in
 * the same way: two pushed a derived name with no check at all (a second
 * fact type between the same entity and value type produced a second
 * column of the same name, and the table could not be created), and the
 * two that did check fell back to a single alternative that could itself
 * be taken. The numeric tail is unbounded so the function is total. A
 * name that is free is returned unchanged, and an `alternative` that is
 * free is preferred over a suffix, so a schema with no collision maps
 * exactly as it did before (barwise-961).
 */
function pushColumn(columns: Column[], column: Column, alternative?: string): string {
  const name = freeColumnName(columns, column.name, alternative);
  columns.push({ ...column, name });
  return name;
}

/**
 * An associative table's primary key: the columns of the fact type's
 * uniqueness that is some entity's preferred identifier (an objectified
 * fact type's, in practice), else of its first one, else of every role (a
 * fact type with no uniqueness at all is a set of rows).
 * It used to be every entity role's columns, whatever the constraints
 * said, so "Encounter has Diagnosis at DiagnosisRank" -- unique on
 * (encounter, diagnosis) and on (encounter, rank) -- was keyed on
 * neither once its rank column existed (barwise-kgh). A uniqueness not
 * chosen here is emitted as UNIQUE by the DDL export's constraint routing.
 */
function associativeKey(
  ft: FactType,
  { byConstraint }: PreferredIdentifiers,
  roleColumns: ReadonlyMap<string, readonly string[]>,
  columns: readonly Column[],
): string[] {
  const uniqueness = ft.internalConstraints.filter((c) => c.type === "internal_uniqueness");
  const chosen = uniqueness.find((c) => c.id !== undefined && byConstraint.has(c.id))
    ?? uniqueness[0];
  if (!chosen) return columns.map((c) => c.name);
  return chosen.roleIds.flatMap((id) => roleColumns.get(id) ?? []);
}

/**
 * Convert a portable DataTypeDef to a SQL type string.
 *
 * Returns parameterized types where applicable (e.g. VARCHAR(50),
 * DECIMAL(10,2)). Falls back to "TEXT" when no DataTypeDef is given.
 */
function conceptualTypeToSql(dataType: DataTypeDef | undefined): string {
  if (!dataType) return "TEXT";

  switch (dataType.name) {
    case "text":
      return dataType.length ? `VARCHAR(${dataType.length})` : "TEXT";
    case "integer":
      return "INTEGER";
    case "decimal":
      if (dataType.length && dataType.scale !== undefined) {
        return `DECIMAL(${dataType.length},${dataType.scale})`;
      }
      if (dataType.length) {
        return `DECIMAL(${dataType.length})`;
      }
      // SQL cannot state a scale without a precision. 38 is the widest
      // precision Snowflake, SQL Server, BigQuery and Postgres all accept,
      // so a value that fit the model fits the column; bare DECIMAL lost
      // the scale (barwise-e5n, ddl-type-round-trip.spec.md D2). A scale
      // above 38 takes itself as the precision, because no engine accepts
      // a scale larger than the precision: DECIMAL(38,39) is invalid
      // everywhere, DECIMAL(39,39) wherever such a scale exists at all
      // (PR #586 review).
      if (dataType.scale !== undefined) {
        return `DECIMAL(${Math.max(38, dataType.scale)},${dataType.scale})`;
      }
      return "DECIMAL";
    case "money":
      return dataType.length
        ? `DECIMAL(${dataType.length},${dataType.scale ?? 2})`
        : "DECIMAL(19,2)";
    case "float":
      return "FLOAT";
    case "boolean":
      return "BOOLEAN";
    case "date":
      return "DATE";
    case "time":
      return "TIME";
    case "datetime":
      return "DATETIME";
    case "timestamp":
      return "TIMESTAMP";
    case "auto_counter":
      return "INTEGER";
    case "binary":
      return dataType.length ? `BINARY(${dataType.length})` : "BLOB";
    case "uuid":
      return "UUID";
    case "other":
      return "TEXT";
  }
}

/**
 * Convert a PreferredIdentifierStrategy to its SQL type string.
 * Returns "TEXT" when no strategy is set (legacy behavior).
 */
function strategyToSqlType(strategy: PreferredIdentifierStrategy | undefined): string {
  switch (strategy) {
    case "integer":
      return "INTEGER";
    case "uuid":
      return "UUID";
    default:
      return "TEXT";
  }
}

/**
 * Resolve the SQL type for an entity type's primary key column.
 *
 * Only for an entity with NO preferred identifying binary. The
 * preferred case is answered by `preferredIdentifyingBinary`, which
 * returns the fact type rather than just its type -- this used to have
 * a first pass that found the same fact type, took its data type, and
 * discarded the fact type, which is how the same identification got
 * mapped twice (barwise-967).
 *
 * Strategy:
 * 1. A binary fact type linking this entity to the value type its
 *    reference mode names -- `toSnake(valueType.name) === referenceMode`,
 *    the same spelling phase 0 gives the key column.
 * 2. Otherwise the fallback: the project's preferredIdentifierStrategy,
 *    or "TEXT" when unset (keyTypeOf).
 *
 * Step 1 used to accept the FIRST value type the entity played, named
 * or not. Over this repository's models that rule fired for 93 entities
 * and named the reference mode's value type for 3; the other 90 keys took
 * an unrelated attribute's type -- `Doctor(provider_id)` typed from
 * `Specialty`, a dbt `orders.order_id` typed DECIMAL(10,2) from
 * `order_total` (dbt-key-type-fidelity.spec.md, WS2). A fallback is a
 * guess the annotations can report; a borrowed type is a wrong answer
 * that looks declared.
 */
function referenceModePkType(
  ot: EntityType,
  key: ReturnType<typeof referenceModeKey>,
  strategy: PreferredIdentifierStrategy | undefined,
): SqlType & { readonly sourceRoleId?: string; } {
  if (!key) return keyTypeOf(undefined, strategy);
  // The entity's role, as a preferred binary records it, so the key
  // column traces to the value type that typed it -- the annotations
  // read its definition through this (PR #567 review).
  const entityRole = key.factType.roles.find((r) => r.playerId === ot.id);
  return { ...keyTypeOf(key.valueType.dataType, strategy), sourceRoleId: entityRole?.id };
}

/**
 * The value type an entity's reference mode names, and the binary that
 * ties them: the first of `referenceModeCandidates`. The mapper types the
 * key column from it for an entity with no preferred identifying binary
 * (an entity that has one is keyed from that binary instead).
 */
function referenceModeKey(
  ot: ObjectType,
  model: OrmModel,
): { readonly valueType: ValueType; readonly factType: FactType; } | undefined {
  return referenceModeCandidates(ot, model)[0];
}

/**
 * Every binary in which an entity plays a value type whose `toSnake` name is
 * the entity's `reference_mode`, in fact type order; the mapper keys from the
 * first. `renameInModel` asks it which reference modes a value-type rename
 * must follow, and refuses a rename that changes the first or adds one, so
 * the rename and the mapper read one rule. Like the mapper's use of it, this
 * says nothing about an entity keyed from a preferred identifying binary.
 */
export function referenceModeCandidates(
  ot: ObjectType,
  model: OrmModel,
): readonly { readonly valueType: ValueType; readonly factType: FactType; }[] {
  if (ot.kind !== "entity") return [];
  const found: { valueType: ValueType; factType: FactType; }[] = [];
  for (const ft of model.factTypes) {
    if (ft.arity !== 2) continue;
    const vp = findValuePlayer(ft, ot, model);
    if (vp && toSnake(vp.name) === ot.referenceMode) found.push({ valueType: vp, factType: ft });
  }
  return found;
}

/** A column's SQL type, whether it was declared or a fallback, and which fallback. */
type SqlType = Pick<Column, "dataType" | "dataTypeDefaulted" | "defaultedByStrategy" | "identity">;

/**
 * A primary key's SQL type. A declared type wins; an undeclared one takes
 * the project's identifier strategy when there is one, and is marked so
 * the annotation can say where the type came from. The strategy used to
 * reach only a key with no identifying value type at all, so a key whose
 * value type existed without a data type exported as TEXT whatever the
 * project said (identifier-strategy-in-exports.spec.md).
 */
function keyTypeOf(
  dataType: DataTypeDef | undefined,
  strategy: PreferredIdentifierStrategy | undefined,
): SqlType {
  if (dataType !== undefined || strategy === undefined) return sqlTypeOf(dataType);
  return {
    dataType: strategyToSqlType(strategy),
    dataTypeDefaulted: true,
    defaultedByStrategy: strategy,
  };
}

/** The SQL type of a declared data type; defaulted when none is declared. */
function sqlTypeOf(dataType: DataTypeDef | undefined): SqlType {
  return {
    dataType: conceptualTypeToSql(dataType),
    dataTypeDefaulted: dataType === undefined,
    ...(dataType?.name === "auto_counter" ? { identity: true } : {}),
  };
}

/**
 * A foreign-key column's type: the referenced key column's, defaulted
 * exactly when that key's was. A missing key column is unreachable by
 * construction (the FK is built from the key's own column names), and
 * gets the TEXT fallback it always had.
 */
function copiedKeyType(pkCol: Column | undefined): SqlType {
  return pkCol
    ? {
      dataType: pkCol.dataType,
      dataTypeDefaulted: pkCol.dataTypeDefaulted,
      ...(pkCol.defaultedByStrategy ? { defaultedByStrategy: pkCol.defaultedByStrategy } : {}),
    }
    : { dataType: "TEXT", dataTypeDefaulted: true };
}

/**
 * Given a binary fact type and an entity, return the value type on
 * the other side of the relationship (if any).
 */
function findValuePlayer(
  ft: { roles: readonly { playerId: string; }[]; },
  ot: ObjectType,
  model: OrmModel,
): ValueType | undefined {
  const role1 = ft.roles[0]!;
  const role2 = ft.roles[1]!;

  if (role1.playerId === ot.id) {
    const other = model.getObjectType(role2.playerId);
    if (other?.kind === "value") return other;
  } else if (role2.playerId === ot.id) {
    const other = model.getObjectType(role1.playerId);
    if (other?.kind === "value") return other;
  }
  return undefined;
}
