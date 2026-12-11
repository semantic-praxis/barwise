# Code import keeps a class with an identifier, whatever it is called

Status: Draft -- no workstream implemented
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-tn4
Touches: barwise/packages/code-analysis/src/formats/TypeScriptImportFormat.ts,
barwise/packages/code-analysis/src/formats/jvmModelBuilder.ts,
+barwise/packages/code-analysis/src/formats/nonEntityNames.ts,
+barwise/packages/code-analysis/tests/formats/nonEntityNames.test.ts,
barwise/packages/code-analysis/tests/formats/TypeScriptImportFormat.test.ts,
barwise/packages/code-analysis/tests/formats/jvmModelBuilder.test.ts,
barwise/trial-baseline.json

In one sentence: the TypeScript, Java and Kotlin importers stop dropping
a class named `Event`, `Request`, `Result` or any other name on their
non-entity list when it has an identifier field, read one shared list,
and name every class they still skip in a warning.

## Principle

**Explicit over implicit**, and its gate corollary, a drop is never
silent. Both importers guess that a class is not an entity from its
name alone (`UTILITY_TYPES`, "Skip common non-entity types"), skip it
with exit 0, and say nothing. `Event`, `Request` and `Result` are
ordinary domain nouns: C06's logistics repository has
`class Event { eventId; eventTimestamp }`, and the import returns
`ScanEvent` and `ShipmentEvent` but no `Event`
(`trial/findings/barwise-tn4/`). The two lists are also a must-agree
copy that already disagrees: the JVM one adds nine names and seven
suffixes.

## Scope

In scope:

- When a class or interface's name is exactly one on the non-entity
  list and it has an identifier field, the importer shall import it as
  an entity type, as it imports any other class. An identifier field is
  `id`, `<name>Id` or `<name>_id`, the fields `inferReferenceMode`
  already reads, or on the JVM a field the class's `@Id` annotation
  marks.
- When the importer skips a class or interface as a non-entity, it
  shall name it in one warning per import, which the CLI prints on
  stderr.
- Both importers shall read the list from one module. The JVM importer
  keeps its framework names (`Controller`, `Service`, `Repository`,
  ...), as an addition the module declares, not as a second copy.

Out of scope:

- A name that matches by suffix (`OrderService`, `UserProps`,
  `OrderDto`). It stays skipped, now by name in the warning. A DTO
  carries the id of the entity it copies, so a field cannot tell it
  from the entity.
- `@Entity`-annotated JVM classes. They already bypass the list.
- Deciding entity-ness from structure alone (Alternatives).

## Inventory

| Module                                                                                | Current state                                              | Verdict                                                           |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| `TypeScriptImportFormat.ts` `buildModelFromContext`, `UTILITY_TYPES`, `isUtilityType` | 17 exact names, two suffixes; skipped silently             | reads `nonEntityNames.ts`; keeps an identified class; one warning |
| `jvmModelBuilder.ts` `buildModelFromJvmContext`, `UTILITY_TYPES`, `isUtilityType`     | the 17 plus 9 exact names, nine suffixes; skipped silently | the same, with the JVM additions                                  |
| `jvmModelBuilder.ts` `inferReferenceMode`                                             | reads `@Id`, `id`, `<camel>Id`                             | unchanged; the identifier test reads the same fields              |
| `TypeScriptImportFormat.ts` `inferReferenceMode`                                      | reads `id`, `<camel>Id`                                    | unchanged                                                         |
| `trial-baseline.json` row `C06/small/1/import:platform-typescript`                    | open, barwise-tn4                                          | removed once the trial lane passes it                             |

No other module reads either list (`grep UTILITY_TYPES`, `isUtilityType`
over `packages/`).

## Target architecture

```ts
// nonEntityNames.ts
export type Language = "typescript" | "jvm";

/** Why a type is skipped as a non-entity by name, or undefined to keep it. */
export function nonEntityByName(
  name: string,
  language: Language,
  identified: boolean,
): "exact" | "suffix" | undefined;

/** The one warning naming every type skipped in an import. */
export function skippedWarning(names: readonly string[]): string | undefined;
```

An exact match returns `undefined` when `identified` is true, so the
caller has one test and one push per skipped name. Each builder works
out `identified` from the fields its own `inferReferenceMode` reads, so
the importer that names a reference mode and the one that keeps the
class agree on what an identifier is.

The warning reads: `Skipped 3 classes and interfaces whose names mark
them as non-entities: OrderController, OrderService, Props. A class
with an id field (id, <name>Id or <name>_id) is kept whatever its name.`
Names are sorted and de-duplicated, so the warning is deterministic.

## Alternatives considered

- **Delete the list; structure decides** (the issue's option b): a
  class with fields is an entity, one with only methods is not. A
  service with injected fields, a DTO, a Spring configuration class and
  an exception with a message field would all import as entity types,
  and the trial's other customers would grow names nobody modelled.
  It is the bigger behaviour change for the same finding.
- **Only warn** (option a). `Event` would still be missing; the trial
  would move from a silent drop to a named one, which still fails the
  acceptance in barwise-tn4.
- **Let an identifier rescue suffix matches too.** `OrderDto` usually
  has `id`, so DTOs would come back as entities beside the entity they
  copy.
- **Register the two lists as a parity pair** instead of sharing them.
  They are already different on purpose (framework names are JVM
  conventions); a parity check would have to encode the difference
  anyway. One module that names the addition says it once.

## Workstreams (each independently shippable)

### 1. One list, identified classes kept, skips named

One pull request: `nonEntityNames.ts`, both builders reading it, the
warning, tests, and the trial baseline row removed.

Acceptance:

- TypeScript: `class Event { eventId: string; eventTimestamp: string }`
  imports `Event` as an entity type with reference mode `eventId`; an
  `interface Props { title: string }` is skipped and named in the
  warning; `class OrderService { private repo: Repo }` is skipped and
  named.
- Java and Kotlin, through `buildModelFromJvmContext`: a class `Request`
  with `id` imports; one with an `@Id`-annotated field `requestNo`
  imports; `OrderService` and `OrderController` stay skipped and are
  named; a class `Event` with no identifier field stays skipped and is
  named.
- No warning when nothing is skipped.
- The trial lane passes `C06/small/1/import:platform-typescript`, and
  its baseline row is removed (the gate fails a stale row).
- Removing the `identified` rescue, or the warning, fails a test.

## API and migration impact

- No export changes: `nonEntityNames.ts` is internal to
  `@barwise/code-analysis`.
- An import of a repository with an identified `Event`, `Request`,
  `Result` (and the rest of the exact names) now has one more entity
  type, and every import that skips a class has one more warning line.
  A guiding model still filters types as before; the rescue runs before
  it, as the name check does today.

## Open decisions (for review)

- **Which names an identifier rescues.** Recommended: exact names only,
  in both languages, the JVM framework names included (`Service` alone
  is a telecom noun as much as `Event` is a logistics one). Suffix
  matches stay skipped by name and are named in the warning.

## Risks and testing

- Trial customers other than C06 may hold an identified class on the
  exact list; the trial lane shows each as a new name in an import, and
  the gate reports it.
- After the change: `npm run build`, code-analysis tests, the trial
  lane.

## Non-goals

- No change to which suffixes are skipped.
- No LLM pass; the deterministic builder only.
