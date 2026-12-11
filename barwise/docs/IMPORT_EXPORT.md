# Import and Export

Barwise converts between ORM 2 models (`.orm.yaml`) and external
formats. Imports produce draft models from existing artifacts. Exports
generate downstream artifacts from validated models.

The examples use the CLI (`barwise`); the MCP server and the VS Code
extension call the same importers and exporters. Every option of every
command is in [the CLI reference](CLI.md).

---

## Exports

All export formats share these options:

- `--no-annotate` -- omit TODO/NOTE comments that flag missing
  definitions, default data types, and expressible constraints
- `--strict` -- refuse to export if the model has validation errors
- `--no-examples` -- exclude population example data from output

Every export runs the validation engine first. In default (non-strict)
mode, validation diagnostics appear as comments in the output.

The DDL, OpenAPI, Avro, dbt and Ossie exports report the constraints
they could not carry,
with a verbalization, a pseudocode predicate and a counterexample for
each. DDL routes what it can into UNIQUE and CHECK clauses per dialect
and reports the rest. OpenAPI, Avro and dbt render only the relational
schema, and none has a UNIQUE or CHECK clause, so they report every
constraint DDL would need one for, or could not express at all, by the
same rule. What each keeps of the schema's keys differs and is not
reported: Avro has no keys or references at all (a primary key is a
`doc` line), OpenAPI enforces no key uniqueness, and dbt writes no
`relationships` test, and no `foreign_key` constraint for a foreign key over
several columns, when `generateRelationshipTests` is false. A key is not reported:
Avro writes it on its columns, and dbt tests it, a key over several columns with
`dbt_utils.unique_combination_of_columns`, which the dbt project must declare. OpenAPI writes it as the item path's parameters. A mandatory role
the mapping does not enforce is reported too; DDL comments it with the reason for its shape.

---

### DDL (SQL)

**Format name**: `ddl`

**Output**: one file of SQL.

**What it produces**: ANSI-compatible `CREATE TABLE` statements with
primary keys, foreign keys, `NOT NULL` constraints, and `UNIQUE`
constraints. Population data renders as `INSERT INTO` statements.

**When to use it**:

- Creating a relational database from an ORM model
- Reviewing the physical schema implied by a conceptual model
- Generating a migration script for a new domain
- Sharing schema definitions with a DBA or database team

**Example**:

```sh
barwise export clinic.orm.yaml --format ddl
barwise export clinic.orm.yaml --format ddl --output schema.sql
barwise export clinic.orm.yaml --format ddl --strict --no-annotate
```

```
@barwise /export this model as DDL
```

**What you get**:

```sql
-- Table: patient
-- Source: EntityType "Patient" (Patient_id)
-- Definition: A person receiving medical care.
CREATE TABLE patient (
  patient_id VARCHAR NOT NULL,
  patient_name VARCHAR NOT NULL,
  PRIMARY KEY (patient_id)
);

-- Table: appointment
-- Source: EntityType "Appointment" (appointment_nr)
CREATE TABLE appointment (
  appointment_nr VARCHAR NOT NULL,
  patient_id VARCHAR NOT NULL,
  appointment_date DATE NOT NULL,
  PRIMARY KEY (appointment_nr),
  FOREIGN KEY (patient_id) REFERENCES patient (patient_id)
);

INSERT INTO patient (patient_id, patient_name) VALUES ('P001', 'Alice');
```

**Annotations**: When enabled (default), SQL comments document:

- Which ORM entity or fact type produced each table
- Entity definitions from the model
- Constraints the DDL cannot express natively (frequency, ring, etc.)

**Constraints that DDL cannot express**: Frequency constraints, ring
constraints (acyclic, intransitive, etc.), and complex multi-role
uniqueness constraints are documented as SQL comments with the FORML
verbalization and pseudocode predicate.

---

### OpenAPI

**Format name**: `openapi`

**Output**: one JSON file.

**What it produces**: An OpenAPI 3.0.0 specification in JSON. Each
entity becomes a schema component, each relationship becomes a
reference. Includes request/response schemas suitable for REST API
generation.

**When to use it**:

- Generating an API specification from a domain model
- Bootstrapping a REST API that conforms to the conceptual model
- Sharing domain structure with frontend or API teams
- Generating client SDKs from the specification

**Example**:

```sh
barwise export clinic.orm.yaml --format openapi
barwise export clinic.orm.yaml --format openapi --output api-spec.json
```

```
@barwise /export this model as openapi
```

**Format-specific options**:

- `title` -- OpenAPI spec title (defaults to model name)
- `version` -- API version string (defaults to `"1.0.0"`)
- `basePath` -- API base path prefix

---

### dbt

**Format name**: `dbt`

**Output**: several files, a dbt project directory.

**What it produces**: A multi-file dbt project structure:

- One SQL model file per entity (with `SELECT` from `source()`)
- A consolidated `models/schema.yml` with column descriptions,
  data types, and tests (not_null, unique, relationships) under
  `data_tests:`. A test's inputs sit under `arguments:`, which dbt reads
  without a warning from 1.10.8 (or from 1.10.5 with the flag
  `require_generic_test_arguments_property: true`) and requires before
  the move to Fusion. A project on dbt before 1.10.5 cannot read them.
- A foreign key over several columns, which no `relationships` test can
  state, as a model-level `foreign_key` constraint
  (`constraints: [{ type: foreign_key, columns, to: ref(...), to_columns }]`),
  which needs dbt 1.9 or later. The export writes no contract, and dbt
  applies a constraint only under an enforced one, so it states the
  reference for readers and for re-import without changing how the model
  builds. Re-importing reads it back as one reference.
- Every uniqueness the DDL export writes as a UNIQUE clause: a `unique`
  test on one column, a `dbt_utils.unique_combination_of_columns` test
  over several. A combination over a nullable column carries a `where`
  filter, so rows with a NULL in it are not tested, as SQL UNIQUE skips
  them. Each model also states its key as a model-level `primary_key`
  constraint (dbt 1.5 or later; metadata without a contract), so a
  re-import never mistakes another unique column for the key.
- Seed CSV files when population data exists

**When to use it**:

- Generating a dbt project from a conceptual model
- Creating a data transformation layer that matches the domain model
- Bootstrapping dbt models with correct column types and tests
- Ensuring dbt models align with documented business rules

**Example**:

```sh
barwise export clinic.orm.yaml --format dbt --output dbt_project/
```

```
@barwise /export this model as dbt
```

**Format-specific options**:

- `sourceName` -- dbt source name in `schema.yml` (defaults to `"raw"`)
- `generateRelationshipTests` -- include dbt relationship tests, and the
  `foreign_key` constraints for multi-column foreign keys
  (defaults to `true`)
- `modelsDir` -- the directory the model files and `schema.yml` are
  written under (defaults to `"models"`; the editor uses
  `"models/staging"`). A relative path inside the project; anything else is
  refused.

**What you get**:

```
dbt_project/
  models/
    schema.yml          -- column definitions, tests, descriptions
    patient.sql         -- SELECT ... FROM {{ source('raw', 'patient') }}
    appointment.sql     -- SELECT ... FROM {{ source('raw', 'appointment') }}
  seeds/
    patient_seed.csv    -- population data (when available)
```

**Annotations**: When enabled, `schema.yml` includes `# TODO:` and
`# NOTE:` comments for missing descriptions, default data types, and
constraints that need manual test implementation.

---

### Avro

**Format name**: `avro`

**Output**: several files, one `.avsc` per table.

**What it produces**: Apache Avro schema definition files (`.avsc`),
one per entity/table. Each file is valid Avro JSON with field names,
types, and documentation.

**When to use it**:

- Defining Avro schemas for Kafka topics or message serialization
- Generating schema registry entries from a domain model
- Ensuring message formats align with the conceptual model
- Creating type-safe serialization schemas for event-driven systems

**Example**:

```sh
barwise export clinic.orm.yaml --format avro --output schemas/
```

```
@barwise /export this model as avro
```

**Format-specific options**:

- `namespace` -- Avro namespace for generated schemas

**What you get**:

```
schemas/
  patient.avsc
  appointment.avsc
```

Each `.avsc` file contains a standard Avro record schema:

```json
{
  "type": "record",
  "name": "patient",
  "namespace": "com.example",
  "fields": [
    { "name": "patient_id", "type": "string", "doc": "..." },
    { "name": "patient_name", "type": "string" }
  ]
}
```

---

### NORMA XML

**Format name**: `norma`

**Output**: one NORMA `.orm` XML file.

**What it produces**: a NORMA `.orm` file that the NORMA modeling tool
(Natural ORM Architect) can open: object types, reference schemes, fact
types and readings, the constraints NORMA has a seat for, subtypes,
objectification, conceptual data types, sample populations, and one
NORMA diagram per saved layout, with each shape where the layout put it.
Shape styling is not written.

**Example**:

```sh
barwise export clinic.orm.yaml --format norma --output clinic.orm
```

**Round trip**: exporting to NORMA and importing the result is not
lossless today. On larger models a subset, exclusion or external
uniqueness constraint can come back on another fact type over the same
roles, and definitions can be dropped (barwise-ro8); a population's
sample flag is dropped, so a sample population comes back as a real one
and can fail validation (barwise-oph). Both are open. The construct by
construct comparison is [NORMA XML vs `.orm.yaml`](NORMA_VS_ORM_YAML.md);
the design is `docs/specs/norma-export.spec.md`.

---

### Ossie

**Format name**: `ossie`

**Output**: one YAML file.

**What it produces**: an Apache Ossie ontology document in YAML. Every
construct the document cannot carry is named in a comment block at its
top, and each constraint with roles that it cannot express is also
reported beside the artifact. The export reads its own output back
through the Ossie importer, and anything that comes back different with
no line naming it gets one (`docs/specs/ossie-export-verified-by-reimport.spec.md`).

**Example**:

```sh
barwise export clinic.orm.yaml --format ossie --output clinic.ossie.yaml
```

The format and its mapping are `docs/specs/ossie-ontology-format.spec.md`.

---

## Imports

Import formats produce draft ORM models from existing artifacts. The
resulting `.orm.yaml` is structurally valid but may need semantic
refinement -- entity definitions, better role names, additional
constraints.

Each import reports a confidence level (`high`, `medium`, or `low`) for
that run, and a list of warnings about assumptions made during parsing.
Each section below says what its importer's confidence rests on.

---

### DDL (SQL)

**Format name**: `ddl`

**Input**: a file.

**What it consumes**: SQL `CREATE TABLE` statements with column
definitions, `PRIMARY KEY`, `FOREIGN KEY`, `NOT NULL`, and `UNIQUE`
constraints.

**When to use it**:

- Reverse-engineering an ORM model from an existing database schema
- Starting a conceptual model from DDL scripts
- Understanding the domain structure implied by a legacy database
- Migrating from a physical-first to conceptual-first approach

**Example**:

```sh
barwise import model schema.sql --format ddl
barwise import model schema.sql --format ddl --output clinic.orm.yaml
barwise import model schema.sql --format ddl --name "Clinic Model"
```

```
@barwise /import-model this DDL as format ddl
```

**What it infers**:

| SQL construct | ORM concept                                    |
| ------------- | ---------------------------------------------- |
| Table         | Entity type                                    |
| Column        | Binary fact type (has-a)                       |
| PRIMARY KEY   | Preferred identifier                           |
| FOREIGN KEY   | One relationship per foreign key, of any width |
| NOT NULL      | Mandatory constraint                           |
| UNIQUE        | Uniqueness constraint                          |

**Confidence**: `medium` -- structural mapping is deterministic but
naming uses heuristics (e.g. `patient_name` becomes a fact type
"Patient has patient-name"). Entity definitions and reading patterns
are not available from DDL alone.

**Limitations**:

- CHECK constraints are not parsed
- Views, triggers, and stored procedures are ignored
- Column comments/descriptions are not extracted
- Verb inference is heuristic (foreign key columns map to generic
  "has" readings)

---

### OpenAPI

**Format name**: `openapi`

**Input**: a file.

**What it consumes**: OpenAPI 3.0 or 3.1 specifications in JSON or
YAML format.

**When to use it**:

- Extracting a domain model from an existing API specification
- Understanding the entity structure behind a REST API
- Creating an ORM model that matches an existing API contract
- Bridging API-first and model-first development

**Example**:

```sh
barwise import model api-spec.json --format openapi
barwise import model api-spec.yaml --format openapi --output clinic.orm.yaml
```

```
@barwise /import-model this OpenAPI spec as format openapi
```

**What it infers**:

| OpenAPI construct      | ORM concept                       |
| ---------------------- | --------------------------------- |
| Schema (object)        | Entity type                       |
| Property (scalar)      | Binary fact type (has-a)          |
| $ref to another schema | Relationship between entities     |
| required array         | Mandatory constraint              |
| enum                   | Value constraint                  |
| minLength/maxLength    | Value constraint (where possible) |
| Array of $ref          | Many-to-many indicator            |

**Confidence**: `medium` -- good structural mapping but semantic gaps
remain. Reference modes are inferred from `id`-suffixed properties.

**Limitations**:

- `oneOf`, `anyOf`, `allOf` composition is not supported
- Non-object schemas (plain strings, arrays) are skipped
- Inline object definitions without names are skipped
- Path/operation information is not used (schema-only)

---

### NORMA XML

**Format name**: `norma`

**Input**: a file.

**What it consumes**: NORMA `.orm` XML files produced by the NORMA
modeling tool (Natural ORM Architect).

**When to use it**:

- Migrating models from NORMA to barwise
- Converting an existing NORMA project to `.orm.yaml` format
- Working with models from ORM 2 textbooks and academic resources

**Example**:

```sh
barwise import norma hospital.orm
barwise import model hospital.orm --format norma
```

**What it preserves**:

- Entity types with reference modes and definitions
- Value types with data type information, and value constraints,
  enumerated values and ranges with open or closed bounds
- All fact types with role names and readings
- Full constraint set: uniqueness, mandatory, frequency, ring,
  subset, equality, exclusion, value constraints
- Subtype relationships
- Preferred identifiers (including external uniqueness)
- Role-level value constraints
- Diagram positions: each NORMA diagram becomes a saved layout, with
  shape positions converted at 96 pixels per inch

**Confidence**: the importer reports `high` on every import. That rates
how directly NORMA's vocabulary maps onto barwise's -- both are ORM 2,
so nothing is guessed -- not how faithfully a model survives a round
trip. A model exported to NORMA and imported again can come back with
constraints moved and definitions dropped (barwise-ro8) and with sample
populations no longer marked as samples (barwise-oph); see the NORMA
export section above.

**Limitations**:

- Shape sizes, colors and connector shapes are not imported (barwise
  draws its own)
- NORMA extensions and custom annotations are not imported
- Some rare constraint patterns may produce import warnings

For a full conceptual comparison of NORMA XML and `.orm.yaml` -- design
intent, a coverage matrix, and the known import gaps -- see
[NORMA XML vs `.orm.yaml`](NORMA_VS_ORM_YAML.md).

---

### SQL

**Format name**: `sql`

**Input**: a file or a directory.

**What it consumes**: raw SQL -- DDL, migrations and queries -- in one
file or a directory of files.

**What it builds**: entity types from the `CREATE TABLE` statements the
input declares, read the way the DDL importer reads them, and reports
what it mines on top of them from joins, `CHECK` clauses and `CASE`
expressions. Input that declares no table at all, such as a file of
queries, builds its entity types from the tables those patterns mention.

**Example**:

```sh
barwise import sql schema.sql
barwise import sql migrations/ --output warehouse.orm.yaml
```

**Confidence**: `medium` when it found any object type, `low` when it
found none. The design is `docs/specs/sql-import-reads-tables.spec.md`.

---

### dbt

**Format name**: `dbt`

**Input**: a directory.

**What it consumes**: a dbt project directory. It reads the schema YAML
files under `models/` (or the project root when there is no `models/`)
for models, columns, descriptions and tests, then reads the SQL
models -- the compiled SQL a previous `dbt compile` left under
`target/compiled/` when it is there, otherwise the models with their
Jinja rendered by stubs -- for joins, filters and `CASE` expressions.
The import does not run dbt itself.

**Example**:

```sh
barwise import dbt dbt_project/
barwise import dbt dbt_project/ --output warehouse.orm.yaml
```

**Confidence**: `medium`, or `low` when the directory holds no dbt
schema. The import also reports, per model and column, what was stated
in the YAML, what was inferred, and what it could not determine.

---

### Ossie

**Format name**: `ossie`

**Input**: a file.

**What it consumes**: an Apache Ossie ontology document, in YAML or
JSON, at the schema version barwise pins.

**Example**:

```sh
barwise import model ontology.yaml --format ossie
```

**Confidence**: `high` when nothing was dropped, `medium` when a warning
names something the model does not carry or a field the pinned schema
does not define. The format and its mapping are
`docs/specs/ossie-ontology-format.spec.md`.

---

### TypeScript

**Format name**: `typescript`

**Input**: a directory.

**What it consumes**: a TypeScript project. It reads type definitions,
enums, validation functions and state transitions, using a TypeScript
language server for type resolution when one is available and pattern
matching otherwise.

**Example**:

```sh
barwise import typescript src/
barwise import typescript src/ --lsp-command "typescript-language-server --stdio"
```

**Confidence**: `high` when it found more than ten patterns, `medium`
when it found some, `low` when it found none.

---

### Java and Kotlin

**Format names**: `java`, `kotlin`

**Input**: a directory.

**What it consumes**: a Java or Kotlin project. Both read Bean
Validation and JPA annotations, enums as value constraints, and class
hierarchies as subtypes; Kotlin also reads sealed classes and data
classes. They share one model builder, so they map what they find the
same way. A language server is used when one is available (`jdtls`,
`kotlin-language-server`), and pattern matching otherwise.

**Example**:

```sh
barwise import java src/main/java
barwise import kotlin src/main/kotlin --lsp-command kotlin-language-server
```

**Confidence**: as for TypeScript, by how many patterns it found.

---

## Transcript extraction

**What it consumes** (`barwise import transcript`): Natural language text describing a business
domain. Meeting transcripts, requirements documents, domain expert
interviews, textbook descriptions, user stories.

Transcript extraction is not a registered format: it is the
`barwise import transcript` command, which sends the text to a language
model, so the same input can produce a different model on another run.
It is described here because it produces a draft model the way the
imports above do.

**When to use it**:

- Extracting a formal ORM model from informal domain descriptions
- Bootstrapping a model from a stakeholder interview transcript
- Converting textbook examples into machine-readable models
- Rapidly prototyping a domain model from written requirements

**Example**:

```sh
barwise import transcript meeting-notes.md
barwise import transcript meeting-notes.md --output clinic.orm.yaml
barwise import transcript meeting-notes.md --model claude-sonnet-4-5-20250929
```

```
@barwise /import extract an ORM model from this transcript
```

**What it extracts**:

- Entity types with definitions and reference modes
- Value types with appropriate data types
- Fact types with natural-language readings
- Constraints (uniqueness, mandatory, value) inferred from context
- Subtype relationships when hierarchies are described
- Population examples when concrete data is mentioned

**LLM providers**:

| Provider  | Configuration                          |
| --------- | -------------------------------------- |
| Copilot   | Default in VS Code (no API key needed) |
| Anthropic | `ANTHROPIC_API_KEY` env var or setting |
| OpenAI    | `OPENAI_API_KEY` env var               |
| Ollama    | `OLLAMA_HOST` env var (local models)   |

**Confidence**: Variable -- depends on transcript clarity and LLM
quality. Every extracted element includes provenance tracing back to
the source text (line numbers, excerpts). Conformance validation
catches structural issues before the model is constructed.

**Post-extraction workflow**:

1. Review the generated `.orm.yaml` for accuracy
2. Run `@barwise /validate` to check structural rules
3. Run `@barwise /review` for semantic quality suggestions
4. Refine manually -- add missing constraints, fix readings
5. Export to downstream formats once the model is stable

---

## Format matrix

The formats barwise registers, by the name `--format` takes. A test
(`packages/cli/tests/docs/importExportDocs.test.ts`) reads this table
and the sections above against the format registry, so a format added,
removed or changed in either place without the other fails it.

| Format       | Import | Export |
| ------------ | ------ | ------ |
| `ddl`        | Yes    | Yes    |
| `openapi`    | Yes    | Yes    |
| `dbt`        | Yes    | Yes    |
| `avro`       | --     | Yes    |
| `norma`      | Yes    | Yes    |
| `ossie`      | Yes    | Yes    |
| `sql`        | Yes    | --     |
| `typescript` | Yes    | --     |
| `java`       | Yes    | --     |
| `kotlin`     | Yes    | --     |

Transcript extraction is not in the table: it is a command, not a
format (see [Transcript extraction](#transcript-extraction)).

---

## Lineage tracking

When exporting from the CLI, barwise maintains a lineage manifest
(`.orm-lineage.json`) adjacent to the source model. The manifest
records:

- Which model was exported and its content hash
- Which format and options were used
- Timestamp of the export
- Which ORM elements produced each output artifact

Use `@barwise /lineage` or `barwise lineage status <source>` to check whether exported
artifacts are stale (model changed since last export). Use
`@barwise /impact` or `barwise lineage impact <source> --element <id>` to see which artifacts would be
affected by changing a specific model element.
