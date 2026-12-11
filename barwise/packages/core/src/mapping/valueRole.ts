import type { FactType } from "../model/FactType.js";
import type { OrmModel } from "../model/OrmModel.js";

/**
 * The role id of the value side of an entity-value binary, if any: where a
 * value constraint declared on the fact type with no role applies.
 *
 * Its own module because two readers need it and one of them cannot import
 * the other: constraint routing reaches the export annotation collector
 * through the verbalizer, so the collector importing routing is a cycle
 * (barwise-1009).
 */
export function valueRoleOf(ft: FactType, model: OrmModel): string | undefined {
  if (ft.arity !== 2) return undefined;
  const valueRole = ft.roles.find(
    (r) => model.getObjectType(r.playerId)?.kind === "value",
  );
  return valueRole?.id;
}
