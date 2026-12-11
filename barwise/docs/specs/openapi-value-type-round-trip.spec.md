# OpenAPI export carries what JSON Schema can say about a value type

Status: Draft -- no workstream implemented

Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-a0h
Touches: barwise/packages/formats/src/openapi/OpenApiExportFormat.ts,
barwise/packages/formats/src/openapi/OpenApiImportFormat.ts,
barwise/packages/formats/src/openapi/renderOpenApi.ts,
barwise/packages/core/src/annotation/ExportAnnotationCollector.ts,
barwise/packages/core/src/mapping/constraintRouting.ts,
barwise/packages/core/src/mapping/index.ts,
+barwise/packages/core/src/mapping/columnValueType.ts,
barwise/packages/core/tests/public/exports.json,
barwise/packages/formats/tests/,
barwise/docs/IMPORT_EXPORT.md,
barwise/trial-baseline.json

An OpenAPI export shall write each value type's definition, text length
and value constraint into the JSON Schema keywords that state them
(`description`, `maxLength`, `enum`, `minimum` and `maximum`), and each
entity type's definition as its schema's `description`; the importer
shall read those keywords back. Today the export writes none of them,
reports the value constraints as dropped, and the importer reads only
`description` and `enum`, so a round trip changes every value type.

## Principle

Explicit over implicit, applied to loss. A format may drop what it
cannot express, but only out loud. OpenAPI can express all four of these
facts in standard JSON Schema; dropping them is a silent loss the format
did not need, and the export's own annotations make it worse: they tell
the reader "Add a definition to the value type" only when the model has
none, so a model that has one reads as fine while the artifact carries
nothing.

## Observed today (at main, 2026-12-11)

Reproduced with the trial finding's own commands
(`trial/findings/barwise-a0h/README.md`) on C02-bank: 351 diff lines,
of which these are the value-type and entity deltas this spec covers.

| Delta                           | Count | Where it is lost                                 |
| ------------------------------- | ----- | ------------------------------------------------ |
| `definition changed`            | 57    | export writes no `description` anywhere          |
| `data type: text(n) -> text`    | 27    | export writes no `maxLength`; import ignores it  |
| `value constraint changed`      | 8     | export writes no `enum`, `minimum` or `maximum`  |
| `data type: decimal/money(p,s)` | 5     | JSON Schema has no precision; see Open decisions |

The issue's description says the exporter emits `maxLength` and `enum`
and the importer drops them. That is not what main does: the generated
document has only `type`, `format`, `nullable` and `$ref` on a property
(`renderOpenApi.ts`, `sqlTypeToOpenApi`). The importer half of the
claim is partly true: `ParsedProperty` declares `maxLength`, `minLength`
and `pattern`, and nothing reads them. `docs/IMPORT_EXPORT.md` says
`minLength/maxLength` become a value constraint; they do not.

The remaining deltas in that diff (renamed readings, reference modes of
subtypes, preferred identifiers) are other findings: the importer's
reference readings (the OpenAPI twin of barwise-ozl), subtypes (declared
loss) and barwise-fly.

## Scope

In scope:

- When a column of an entity's table traces to a value type (through
  its `sourceRoleId`, the path the export annotations already use), the
  OpenAPI export shall write that value type's definition as the
  property's `description`.
- When that value type is text with a length, the export shall write
  `maxLength`.
- When its value constraint lists only values, the export shall write
  them as `enum`; when it is one range over a numeric type, `minimum`
  and `maximum`, with `exclusiveMinimum: true` or `exclusiveMaximum: true`
  for an open bound (the boolean form, since the export writes OpenAPI
  3.0.0).
- When an entity type has a definition, the export shall write it as
  its component schema's `description`.
- The export's constraint report shall list a value constraint only
  when the export did not write it.
- When a string property has `maxLength`, the importer shall give the
  value type that length; when a numeric property has `minimum` or
  `maximum`, the importer shall give it that range as a value constraint.

Out of scope: decimal precision and scale (Open decisions), a value
constraint with both values and ranges or with several ranges (stays
reported), role-level value constraints (stay reported), the reference
readings, and dbt, which drops definitions and value constraints the
same way (barwise-vsp; its own spec).

## Inventory

| Module                                          | Current state                                                   | Verdict                                                      |
| ----------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------ |
| `formats/src/openapi/renderOpenApi.ts`          | renders a `RelationalSchema` with no model facts                | unchanged; facets are added after rendering                  |
| `formats/src/openapi/OpenApiExportFormat.ts`    | renders, injects `x-barwise-annotations`, reports dropped specs | adds model facets; passes what it wrote to the report        |
| `formats/src/openapi/OpenApiImportFormat.ts`    | reads `description`, `enum`; parses and ignores `maxLength`     | reads `maxLength`, `minimum`, `maximum`                      |
| `core/src/annotation/ExportAnnotationCollector` | private `findValueTypeForRole` maps a column to its value type  | imports the shared helper instead                            |
| `core/src/mapping/constraintRouting.ts`         | `unreportedConstraintSpecs(model, schema)` reports every spill  | takes an optional predicate for value constraints it carried |
| `+core/src/mapping/columnValueType.ts`          | (new)                                                           | the one column-to-value-type lookup, public in `/mapping`    |

## Target architecture

```
@barwise/core/mapping
  columnValueType(column, model) -> ValueType | undefined   (moved, now public)
  unreportedConstraintSpecs(model, schema, carried?)        (optional predicate)

@barwise/formats openapi
  OpenApiExportFormat.export
    schema   = RelationalMapper.map(model)
    spec     = renderOpenApi(schema, ...)                    (unchanged)
    written  = addModelFacets(spec, schema, model)           (new, local)
    report   = unreportedConstraintSpecs(model, schema, (c) => written.has(c))
  OpenApiImportFormat
    maxLength -> dataType.length; minimum/maximum -> ranges   (new reads)
```

The facets go on after rendering, the way `injectAnnotationExtensions`
already adds `x-barwise-annotations`, so `renderOpenApi` keeps its
schema-only contract and its other callers are untouched.

## Alternatives considered

- **Pass the model into `renderOpenApi`.** It already accepts one, for
  population examples, and defaults `includeExamples` to true; the
  export never passes it. Passing it now would turn examples on for
  every model with a population, a second behavior change hidden in
  this one. Rejected for this spec.
- **Copy `findValueTypeForRole` into formats.** Two copies of the
  column-to-value-type rule would have to agree, and barwise-kgh already
  showed that rule is easy to get wrong for n-ary value roles. Moving it
  to `/mapping` and exporting it is one definition with two callers.
- **Declare definitions and lengths in `trial/loss-sets/openapi.json`.**
  That would hide a loss the format does not need to have.

## Workstreams (each independently shippable)

### 1. The importer reads `maxLength`, `minimum` and `maximum`

Independent of the export: third-party specifications use these
keywords today, and `docs/IMPORT_EXPORT.md` already claims them. The
docs table is corrected in the same PR.

### 2. The export writes the facets and reports only what it dropped

Moves the column lookup to `/mapping` (one new public name, pinned in
`exports.json`), adds the facets after rendering, and gives
`unreportedConstraintSpecs` its predicate. Once it lands, the C02
reproduction loses the 92 definition, length and value-constraint
deltas in the table above; the 5 decimal ones stay.

### 3. Trial rows

Re-run the trial lane's OpenAPI round trip and reclassify the
`model-roundtrip:openapi` rows; what remains belongs to the other
findings named above.

## API and migration impact

- `@barwise/core/mapping` gains `columnValueType`; `unreportedConstraintSpecs`
  gains an optional third parameter. No existing call changes.
- Exported OpenAPI documents gain keywords. A consumer that rejects
  unknown keywords is not a concern: all four are JSON Schema keywords
  OpenAPI 3.0 lists for a Schema Object.

## Open decisions (for review)

- **Decimal precision and scale.** JSON Schema has no precision. The
  options are an extension keyword (`x-barwise-precision`), `multipleOf`
  for scale only, or declaring it as documented loss in
  `trial/loss-sets/openapi.json` and `docs/IMPORT_EXPORT.md`. I
  recommend declaring it as loss: an extension is read only by barwise,
  and `multipleOf: 0.01` reads to a client as a validation rule, which
  is a stronger claim than the model makes.
- **Value constraints this spec leaves reported.** Values with ranges,
  several ranges, and role-level constraints could be written with
  `anyOf` or on the property instead of the value type. I recommend
  leaving them reported for now; they are 0 of the 8 in C02.

## Risks and testing

- Exports change for every model with definitions, lengths or value
  constraints. Existing OpenAPI export tests that compare whole
  documents will need their expected output updated; each such update is
  a keyword added, never one removed.
- A round-trip test per facet: export, import, and `diff` shows no change
  for definitions, text length, an enum and a closed and a half-open
  range.
- The report test: a model whose only value constraint is written as
  `enum` reports no constraint; one with values and ranges still does.

## Non-goals

- No change to the relational mapping, `renderOpenApi`'s signature or
  the population examples.
- No change to dbt or Avro.
