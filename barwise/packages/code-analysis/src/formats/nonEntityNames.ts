/**
 * Which types a code importer skips as non-entities by name, shared by the
 * TypeScript and JVM model builders (docs/specs/code-import-non-entity-names.spec.md).
 *
 * The list is a guess made on the name alone, so it is checked in two
 * steps. A name that IS a listed word (`Event`, `Request`, `Service`) is an
 * ordinary domain noun as often as not, and is kept when the type has an
 * identifier. A name that only ENDS in one (`OrderService`, `OrderDto`)
 * stays skipped whatever its fields: a DTO carries the id of the entity it
 * copies, so a field cannot tell the two apart. Every skip is named in one
 * warning, so no type is dropped without a word (barwise-tn4: C06's
 * `class Event { eventId; ... }` vanished with exit 0).
 *
 * One module, not two lists: the JVM builder used to carry a longer copy of
 * the TypeScript one, and the two had already drifted. The JVM additions are
 * framework conventions, declared here as such.
 */

export type Language = "typescript" | "jvm";

/** Names skipped when a type is called exactly this, in every language. */
const SHARED_EXACT = [
  "Props",
  "State",
  "Config",
  "Options",
  "Params",
  "Args",
  "Result",
  "Response",
  "Request",
  "Error",
  "Event",
  "Handler",
  "Callback",
  "Listener",
  "Logger",
  "Context",
  "Middleware",
] as const;

/** JVM framework names (Spring, JPA conventions), skipped on the JVM only. */
const JVM_EXACT = [
  "Controller",
  "Service",
  "Repository",
  "Dto",
  "DTO",
  "Mapper",
  "Builder",
  "Factory",
  "Exception",
  "Application",
] as const;

const SHARED_SUFFIXES = ["Props", "Config"] as const;

const JVM_SUFFIXES = [
  "Controller",
  "Service",
  "Repository",
  "Dto",
  "DTO",
  "Mapper",
  "Exception",
] as const;

const EXACT: Record<Language, ReadonlySet<string>> = {
  typescript: new Set(SHARED_EXACT),
  jvm: new Set([...SHARED_EXACT, ...JVM_EXACT]),
};

const SUFFIXES: Record<Language, readonly string[]> = {
  typescript: SHARED_SUFFIXES,
  jvm: [...SHARED_SUFFIXES, ...JVM_SUFFIXES],
};

/**
 * Whether a type is skipped by its name. The exact test comes first, so
 * `Service` with an identifier is kept even though it also ends in
 * `Service`; only a name that merely ends in a listed word ignores
 * `identified`.
 */
export function skippedByName(name: string, language: Language, identified: boolean): boolean {
  if (EXACT[language].has(name)) return !identified;
  return SUFFIXES[language].some((s) => name.endsWith(s));
}

/** `<snake>_id` for a type name: `order_item_id` for `OrderItem`. */
export function snakeIdName(name: string): string {
  return `${name.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "")}_id`;
}

/**
 * The member that identifies the type, if the collected members have one:
 * `id`, then `<camel>Id`, then `<snake>_id` (`eventId` or `event_id` for
 * `Event`). Both builders read their reference mode from this as well, so
 * the field that keeps a listed type is the field its reference mode names.
 */
export function identifierMember(
  name: string,
  members: readonly string[] | undefined,
): string | undefined {
  if (!members) return undefined;
  const camel = `${name.charAt(0).toLowerCase()}${name.slice(1)}Id`;
  // Two snake spellings, which differ only for a run of capitals: `dto_id`
  // for `DTO` as a person writes it, and `d_t_o_id` as the reference-mode
  // fallback spells it.
  const wordSnake = `${name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}_id`;
  return ["id", camel, wordSnake, snakeIdName(name)].find((m) => members.includes(m));
}

/** Whether the collected members name an identifier for the type. */
export function hasIdentifierMember(
  name: string,
  members: readonly string[] | undefined,
): boolean {
  return identifierMember(name, members) !== undefined;
}

/**
 * The skipped names the warning still owes: all of them, except a name the
 * code also declares as an enum or a type alias that the import added. A
 * value type of that name made from anything else, such as a state field
 * called `state`, is a different thing, so the skipped class stays named.
 */
export function leftOutNames(
  skipped: readonly string[],
  types: readonly { readonly name: string; readonly kind: string; }[],
  present: (name: string) => boolean,
): string[] {
  return skipped.filter((n) =>
    !(present(n)
      && types.some((t) => t.name === n && (t.kind === "enum" || t.kind === "type_alias")))
  );
}

/** The one warning naming every type an import skipped, or undefined. */
export function skippedWarning(names: readonly string[], language: Language): string | undefined {
  const sorted = [...new Set(names)].sort();
  if (sorted.length === 0) return undefined;
  const what = sorted.length === 1
    ? "1 class or interface whose name marks it as a non-entity"
    : `${sorted.length} classes or interfaces whose names mark them as non-entities`;
  const annotation = language === "jvm" ? ", or an @Id field" : "";
  return `Skipped ${what}: ${sorted.join(", ")}. `
    + `A type with an identifier (a field id, <name>Id or <name>_id${annotation}) `
    + "is kept unless its name only ends in a listed word.";
}
