# Code import keeps a class with an identifier, whatever it is called

Status: Implemented (see Implementation notes)
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-tn4
Plan-reviewed: e370d463 (code-review, pr-review)
Touches: barwise/packages/code-analysis/src/formats/TypeScriptImportFormat.ts,
barwise/packages/code-analysis/src/formats/jvmModelBuilder.ts,
+barwise/packages/code-analysis/src/formats/nonEntityNames.ts,
+barwise/packages/code-analysis/tests/formats/nonEntityNames.test.ts,
barwise/packages/code-analysis/tests/formats/TypeScriptImportFormat.test.ts,
barwise/packages/code-analysis/tests/formats/JavaImportFormat.test.ts,
barwise/packages/code-analysis/tests/formats/KotlinImportFormat.test.ts,
barwise/packages/code-analysis/tests/formats/jvmModelBuilder.test.ts,
barwise/trial-baseline.json,
barwise/trial/findings/catalog.json

In one sentence: the TypeScript, Java and Kotlin importers stop dropping
a class named exactly `Event`, `Request`, `Result` or another name on
their non-entity list when it has an identifier field, read one shared
list, and name every class they still skip in a warning.

## Principle

**Explicit over implicit**, and its gate corollary, a drop is never
silent. Both importers guess that a class is not an entity from its
name alone (`UTILITY_TYPES`, "Skip common non-entity types"), skip it
with exit 0, and say nothing. `Event`, `Request` and `Result` are
ordinary domain nouns: C06's logistics repository has
`class Event { eventId; eventTimestamp }`, and the import returns
`ScanEvent` and `ShipmentEvent` but no `Event`
(`trial/findings/barwise-tn4/`). The two lists are also a must-agree
copy that already disagrees: the JVM one adds ten exact names and seven
suffixes.

## Scope

In scope:

- When a class or interface's name is exactly one on the non-entity
  list and it has an identifier, the importer shall import it as an
  entity type, as it imports any other class. It has an identifier when
  its collected members include `id`, `<camel>Id` or `<snake>_id`
  (`eventId`, `event_id` for `Event`), or, on the JVM, when an `@Id`
  annotation names it as its class. The exact test runs before the
  suffix test, so `Service` with an `id` is kept and `OrderService` is
  not.
- When the importer skips a class or interface as a non-entity, it
  shall name it in one warning per import, which the CLI prints on
  stderr.
- Both importers shall read the list from one module. The JVM importer
  keeps its framework names (`Controller`, `Service`, `Repository`,
  ...), as an addition the module declares, not as a second copy.

Out of scope:

- A name that matches only by suffix (`OrderService`, `UserProps`,
  `OrderDto`). It stays skipped, now by name in the warning. A DTO
  carries the id of the entity it copies, so a field cannot tell it
  from the entity.
- `@Entity`-annotated JVM classes. They already bypass the list.
- A guiding model that names a listed type. `filterByGuidingModel` runs
  in the context assemblers, before the builder, and the builder does
  not know which names a guiding model declared; a declared `Event`
  with no identifier is still skipped, now by name. Filed as
  barwise-nno: a declared name should bypass the list.
- Members the collectors do not read today: TypeScript fields with an
  access modifier (`public eventId: string`), constructor parameter
  properties, and Kotlin constructor properties
  (`class Request(val id: Long)`; barwise-dyq covers Kotlin classes
  with no body). A class whose identifier is declared only that way is
  still skipped, and named. Filed as barwise-34o for
  TypeScript.
- Deciding entity-ness from structure alone (Alternatives).

## Inventory

| Module                                                                                | Current state                                                                 | Verdict                                                                               |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `TypeScriptImportFormat.ts` `buildModelFromContext`, `UTILITY_TYPES`, `isUtilityType` | 17 exact names, two suffixes; skipped silently                                | reads `nonEntityNames.ts`; keeps an identified class; one warning                     |
| `jvmModelBuilder.ts` `buildModelFromJvmContext`, `UTILITY_TYPES`, `isUtilityType`     | the 17 plus 10 exact names, nine suffixes; skipped silently                   | the same, with the JVM additions and `@Id`                                            |
| `context/TypeCollector.ts` `extractMembers`                                           | reads `name:`, `readonly name:`, `val`/`var name:`, Java `private Type name;` | unchanged; its limits are out of scope                                                |
| `trial-baseline.json` row `C06/small/1/import:platform-typescript`                    | open, barwise-tn4                                                             | removed once the trial lane passes it                                                 |
| `trial/findings/catalog.json` class `code-import-utility-name-skip`                   | names barwise-tn4                                                             | removed with its last row, since `check:findings` fails a class whose issue is closed |

No other module reads either list (`grep UTILITY_TYPES`, `isUtilityType`
over `packages/`).

## Target architecture

```ts
// nonEntityNames.ts
export type Language = "typescript" | "jvm";

/** Whether a type is skipped by name; an exact match yields to an identifier. */
export function skippedByName(
  name: string,
  language: Language,
  identified: boolean,
): boolean;

/** Whether the members name an identifier: id, <camel>Id or <snake>_id. */
export function hasIdentifierMember(
  name: string,
  members: readonly string[] | undefined,
): boolean;

/** The one warning naming every type skipped in an import, or undefined. */
export function skippedWarning(
  names: readonly string[],
  language: Language,
): string | undefined;
```

Each builder computes `identified` as `hasIdentifierMember(...)`, or on
the JVM also an `@Id` annotation whose `className` is the type, and
pushes the name when `skippedByName` is true. The warning, for a JVM
import that skipped two:

`Skipped 2 classes or interfaces whose names mark them as non-entities:
OrderController, OrderService. A type with an identifier (a field id,
<name>Id or <name>_id, or an @Id field) is kept unless its name only
ends in a listed word.`

It says "1 class or interface" for one, sorts and de-duplicates the
names, and leaves out "or an @Id field" for TypeScript.

## Alternatives considered

- **Delete the list; structure decides** (the issue's option b): a
  class with fields is an entity, one with only methods is not. A
  service with injected fields, a DTO, a Spring configuration class and
  an exception with a message field would all import as entity types,
  and the trial's other customers would grow names nobody modelled.
  It is the bigger behaviour change for the same finding.
- **Only warn** (option a). `Event` would still be missing, which fails
  barwise-tn4's acceptance.
- **Let an identifier rescue suffix matches too.** `OrderDto` usually
  has `id`, so DTOs would come back as entities beside the entity they
  copy.
- **Register the two lists as a parity pair** instead of sharing them.
  They differ on purpose (framework names are JVM conventions); a
  parity check would have to encode the difference anyway. One module
  that names the addition says it once.
- **Widen `extractMembers` here** to read access modifiers. Every
  import's members would change, and with them reference modes across
  the trial; it is its own change, barwise-34o.

## Workstreams (each independently shippable)

### 1. One list, identified classes kept, skips named

One pull request: `nonEntityNames.ts`, both builders reading it, the
warning, tests, and the trial baseline row and catalog class removed.

Acceptance, through the import formats on source files unless named
otherwise:

- TypeScript: `export class Event { eventId: string; eventTimestamp:
  string; }` imports `Event` as an entity type with reference mode
  `eventId`; `interface Props { title: string }` is skipped and named
  in the warning; `interface UserConfig { id: string }` is skipped,
  since a suffix match ignores the identifier, and named. (`OrderService`
  is not on the TypeScript list, and imports as it does today.)
- Java: `public class Event { private Long eventId; ... }` imports
  `Event`; `public class Request { @Id private String requestNo; }`
  imports `Request` (the `@Id` rule); `public class OrderService` is
  skipped and named.
- Kotlin: `class Event { val eventId: Long = 0 }` imports `Event`.
- Through `buildModelFromJvmContext`: an identified `Service` is kept
  and `OrderService` with `id` is not (exact before suffix); `Event`
  with no identifier is skipped and named.
- `nonEntityNames.test.ts`: the warning's text, singular and plural,
  per language; no warning when nothing is skipped.
- The trial lane passes `C06/small/1/import:platform-typescript`; its
  baseline row and catalog class are removed. Other rows whose detail
  counts names on stderr (the C05 and C11 Kotlin imports) may change
  detail, and are updated in the same pull request if they do.
- Removing the identifier rescue, the exact-before-suffix order, or the
  warning fails a test.

## API and migration impact

- No export changes: `nonEntityNames.ts` is internal to
  `@barwise/code-analysis`.
- An import of a repository with an identified type on the exact list
  has one more entity type, and with it the fact types the member-name
  rules derive from it: TypeScript's step 4 and the JVM `@ManyToOne`
  rule match a member name such as `event` to an entity `Event`, so
  `class Shipment { event: Event }` now gives a fact type between
  `Shipment` and `Event`. Every import that skips a class has one more
  warning line.

## Open decisions (for review)

- **Which names an identifier rescues.** Recommended: exact names only,
  in both languages, the JVM framework names included (`Service` alone
  is a telecom noun as much as `Event` is a logistics one). Suffix
  matches stay skipped and are named in the warning.

## Risks and testing

- Trial customers other than C06 may hold an identified class on the
  exact list, and gain an entity and its fact types; the trial lane
  shows each, and the gate reports a new failure if one breaks an
  expectation.
- Rows whose detail counts what stderr names may change detail
  (Acceptance).
- After the change: `npm run build`, code-analysis tests, the trial
  lane.

## Non-goals

- No change to which suffixes are skipped.
- No LLM pass; the deterministic builder only.

## Implementation notes

- Implemented as planned. The plan's TypeScript acceptance first named
  `class OrderService` as skipped; the TypeScript list has no `Service`
  suffix and never skipped it, so the case became
  `interface UserConfig { id: string }`, which also shows that a suffix
  match ignores an identifier.
- A type that already exists in the model (an enum of the same name)
  is checked before the name, so the warning names only types the
  import left out.
- Mutations, each caught: the identifier rescue removed; the suffix test
  before the exact one; either builder's warning dropped; the JVM `@Id`
  test removed; the `<snake>_id` form removed; the JVM builder reading
  the TypeScript list. A comment-only control was not caught.
- After code review. Both builders now read their reference mode from
  `identifierMember` in `nonEntityNames.ts`, so a type kept by an
  identifier member gets that member as its reference mode, unless a JVM
  `@Id` in the same file names another field. `identifierMember` reads
  both snake spellings, which differ only for a run of capitals: `dto_id`
  for `DTO`, and `d_t_o_id` as the reference-mode fallback spells it. So
  a `DTO` with a `dto_id` field now gets that field as its reference
  mode, where it used to get `d_t_o_id`; the fallback for a type with no
  such member is unchanged.
- The warning is built last and leaves out a skipped name only when the
  code also declares it as an enum or a type alias that the import
  added. A value type of the same name made another way, such as `State`
  from a state field, does not hide the skipped class.
- The JVM `@Id` lookup matches the annotation's file as well as its class,
  both in the rescue and in the reference mode, so a same-named class
  elsewhere cannot keep a type or lend it a field.
- Each of these was mutated and caught. The review's other finding, that
  member collection reads method bodies, is older than this change and is
  noted on barwise-34o.
