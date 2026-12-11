# Import and Export

Barwise converts between ORM 2 models (`.orm.yaml`) and external
formats. Imports produce draft models from existing artifacts. Exports
generate downstream artifacts from validated models.

All formats are available through the CLI (`barwise`), MCP server
(`barwise-mcp`), VS Code extension (`@barwise`), and programmatic API.

The formats are the ones in the format registry, each named here as
`--format` takes it; the [format matrix](#format-matrix) lists what each
reads and writes, and a test in the CLI package fails when the matrix or
a format's section here disagrees with the registry. Transcript import
is not one of them: it is its own command, described under
[Transcript import (LLM)](#transcript-import-llm).

---

## Exports

Three options are common to exports, though not every export reads each
one:

- `--no-annotate` -- omit TODO/NOTE comments that flag missing
  definitions, default data types, and expressible constraints. Read by
  DDL, OpenAPI, Avro and dbt.
- `--strict` -- refuse to export if the model has validation errors.
  Read by every export but Ossie.
- `--no-examples` -- exclude population example data from output. Read
  by DDL and dbt.

An export that does not read an option ignores it. Every export but
Ossie runs the validation engine first. In default (non-strict)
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

### DDL (SQL)

**Format name**: `ddl`

**What it produces**: `CREATE TABLE` statements for one SQL dialect
(`--dialect`, `ansi` when it is not given) with primary keys, foreign
keys, `NOT NULL` constraints, and `UNIQUE` and `CHECK` constraints where
the dialect has them; see [Dialects](#dialects). Population data renders as `INSERT INTO` statements.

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

#### Dialects

`--dialect` names the engine the DDL is for. Each dialect routes four
kinds of constraint one of three ways
(`core/src/mapping/dialectCapabilities.ts`):

- **native**: the engine parses and enforces the clause.
- **informational**: the engine accepts the clause but does not enforce
  it. The export marks it `NOT ENFORCED` where the dialect has that
  syntax, and otherwise with a comment.
- **absent**: the engine has no such clause. The constraint becomes a
  SQL comment and is reported beside the artifact, like any constraint
  the export could not carry.

| Dialect      | Primary key   | Foreign key   | UNIQUE        | CHECK  |
| ------------ | ------------- | ------------- | ------------- | ------ |
| `ansi`       | native        | native        | native        | native |
| `snowflake`  | informational | informational | informational | absent |
| `bigquery`   | informational | informational | absent        | absent |
| `postgres`   | native        | native        | native        | native |
| `mysql`      | native        | native        | native        | native |
| `redshift`   | informational | informational | informational | absent |
| `databricks` | informational | informational | absent        | native |

`NOT NULL` is enforced by every dialect and is not routed. Data types
are written the same way for every dialect. Any other `--dialect` value
is refused.

```sh
barwise export clinic.orm.yaml --format ddl --dialect snowflake --output schema.sql
```

---

### OpenAPI

**Format name**: `openapi`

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

**What it produces**: A NORMA `.orm` XML file that NORMA (Natural ORM
Architect) can open: object types, reference schemes, fact types and
their readings, constraints, subtypes, objectification and conceptual
data types. It writes no diagram geometry, so the file opens in NORMA
with an empty diagram surface.

**Example**:

```sh
barwise export clinic.orm.yaml --format norma --output clinic.orm
```

**What it reports**: nothing beside the file. Unlike the relational
exports, it returns no list of constraints it could not carry. `--strict`
refuses a model with validation errors; the other two common options
have no effect on it.

**Known open defects**: a model exported here and imported back does not
come back whole. Subset, exclusion and external uniqueness constraints
come back on other roles and definitions are dropped (barwise-ro8), and
the population sample flag is dropped, so a valid model can come back
invalid (barwise-oph).

---

### Apache Ossie

**Format name**: `ossie`

**What it produces**: An Apache Ossie ontology document in YAML, at Ossie
version `0.2.0.dev0`. A comment block at the top of the document names
every construct of the model the document could not carry, one
`# barwise:` line each. The export then reads its own output back
through the Ossie importer and adds a line for anything that comes back
different with no line naming it
(`docs/specs/ossie-export-verified-by-reimport.spec.md`). A constraint
over roles that it cannot express is also reported beside the artifact,
as for the relational exports; any other loss is named only in the
comment block. It runs no validation and reads none of the three common
options, so `--strict` does not refuse an invalid model here.

**Example**:

```sh
barwise export flights.orm.yaml --format ossie --output flights.ontology.yaml
```

The mapping is `docs/specs/ossie-ontology-format.spec.md`.

---

## Imports

Import formats produce draft ORM models from existing artifacts. The
resulting `.orm.yaml` is structurally valid but may need semantic
refinement -- entity definitions, better role names, additional
constraints.

Each import reports a confidence level (`high`, `medium`, or `low`) and
a list of warnings about assumptions made during parsing.

### DDL (SQL)

**Format name**: `ddl`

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

**What it consumes**: NORMA `.orm` XML files produced by the NORMA
modeling tool (Natural ORM Architect).

**When to use it**:

- Migrating models from NORMA to barwise
- Converting an existing NORMA project to `.orm.yaml` format
- Preserving full-fidelity ORM models from a graphical editor
- Working with models from ORM 2 textbooks and academic resources

**Example**:

```sh
barwise import model hospital.orm --format norma
```

**What it preserves**:

- Entity types with reference modes and definitions
- Value types with data type information
- All fact types with role names and readings
- Full constraint set: uniqueness, mandatory, frequency, ring,
  subset, equality, exclusion, value constraints
- Subtype relationships
- Preferred identifiers (including external uniqueness)
- Role-level value constraints

**Confidence**: `high` -- NORMA XML is a native ORM format, and the
import reads NORMA's own constructs deterministically. That rates the
import of a file NORMA wrote, not a round trip: a model exported to
NORMA and imported back currently loses what barwise-ro8 and barwise-oph
name (see the [NORMA export](#norma-xml)).

**Limitations**:

- Diagram layout information is not preserved (barwise generates its
  own layouts)
- NORMA extensions and custom annotations are not imported
- Some rare constraint patterns may produce import warnings

For a full conceptual comparison of NORMA XML and `.orm.yaml` -- design
intent, a coverage matrix, and the known import gaps -- see
[NORMA XML vs `.orm.yaml`](NORMA_VS_ORM_YAML.md).

---

### SQL

**Format name**: `sql`

**What it consumes**: Raw SQL: one file, or a directory of `.sql` files
(DDL, migrations, queries).

**Example**:

```sh
barwise import sql schema.sql
barwise import sql ./migrations --dialect postgres --output model.orm.yaml
```

**What it infers**: When the input declares tables, each `CREATE TABLE`
becomes an entity type through the same reader as the `ddl` import, and
the joins, `CHECK` and `CASE` patterns mined from the rest are reported
on top. A table the queries mention but no statement declares is named
in a warning, not invented. Input with no `CREATE TABLE` at all (query
files only) builds its entity types from the tables and joins the
queries mention (`docs/specs/sql-import-reads-tables.spec.md`).
`--dialect` takes the values listed under [Dialects](#dialects) and
refuses any other. The options are in
[`import sql`](CLI.md#import-sql).

---

### dbt

**Format name**: `dbt`

**What it consumes**: A dbt project directory: the schema YAML files
under `models/` (or the project root when there is no `models/`), and
the SQL models, compiled with `dbt compile` or, without dbt, by a stub
Jinja renderer.

**Example**:

```sh
barwise import dbt ./dbt_project --output model.orm.yaml
```

**What it infers**: an entity type for each model with an identifiable
key, fact types for its columns and relationship tests, and the
constraints its tests and SQL patterns state. A model with no
identifiable key is skipped. The SQL dialect is detected from the
environment and the dbt profiles ([`import dbt`](CLI.md#import-dbt)).

---

### Apache Ossie

**Format name**: `ossie`

**What it consumes**: An Apache Ossie ontology document in YAML or JSON,
at Ossie version `0.2.0.dev0`; any other version is refused.

**Example**:

```sh
barwise import model flights.ontology.yaml --format ossie
```

**Confidence**: `high` when nothing was dropped; `medium` when a warning
names a construct the model does not carry, or a field the pinned
schema does not define (`docs/specs/ossie-ontology-format.spec.md`,
`docs/specs/ossie-unknown-fields.spec.md`).

---

### TypeScript, Java and Kotlin

**Format name**: `typescript`

**Format name**: `java`

**Format name**: `kotlin`

**What it consumes**: A code project directory. Each importer starts the
language's language server when one is available (`--lsp-command` names
another) and falls back to pattern matching on the source when none
starts. It reads type definitions, enumerations, validation functions
and state transitions. No model is called.

**Example**:

```sh
barwise import typescript ./my-app --output model.orm.yaml
barwise import java ./service --lsp-command jdtls
barwise import kotlin ./service
```

The options are in [`import typescript / java / kotlin`](CLI.md#import-typescript--java--kotlin).

---

## Transcript import (LLM)

Transcript import is not a registered format and has no row in the
matrix: it is the `barwise import transcript` command, which calls a
language model, where every format above reads its input
deterministically.

**What it consumes**: Natural language text describing a business
domain. Meeting transcripts, requirements documents, domain expert
interviews, textbook descriptions, user stories.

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

**Options worth knowing** (all in [`import transcript`](CLI.md#import-transcript)):

- `--samples <n>` extracts n times (2 to 5; 1 is the plain import) and
  reports where the runs disagree as ambiguities; the model written is
  the run that agrees most with the others. It multiplies the model cost
  by n.
- `--alternatives` also reports one alternative framing at the top
  structural fork.
- `--trail` writes a `<model>.trail.json` reasoning-trail file beside
  the model. It needs `--output`; without it, no trail is written.

**Post-extraction workflow**:

1. Review the generated `.orm.yaml` for accuracy
2. Run `@barwise /validate` to check structural rules
3. Run `@barwise /review` for semantic quality suggestions
4. Refine manually -- add missing constraints, fix readings
5. Export to downstream formats once the model is stable

---

## Format matrix

One row per registered format. Import reads a file unless the
section says a directory; "Export writes" is whether an export is one
file or several. Confidence is in each format's section, where it can
say why.

| Format       | Import | Export | Export writes |
| ------------ | ------ | ------ | ------------- |
| `ddl`        | Yes    | Yes    | one file      |
| `openapi`    | Yes    | Yes    | one file      |
| `dbt`        | Yes    | Yes    | several files |
| `avro`       | --     | Yes    | several files |
| `norma`      | Yes    | Yes    | one file      |
| `ossie`      | Yes    | Yes    | one file      |
| `sql`        | Yes    | --     | --            |
| `typescript` | Yes    | --     | --            |
| `java`       | Yes    | --     | --            |
| `kotlin`     | Yes    | --     | --            |

---

## Lineage tracking

When exporting from the CLI, barwise maintains a lineage manifest
(`.orm-lineage.json`) adjacent to the source model. The manifest
records:

- Which model was exported and its content hash
- Which format and options were used
- Timestamp of the export
- Which ORM elements produced each output artifact

Use `@barwise /lineage` or `barwise lineage status` to check whether
exported artifacts are stale (model changed since last export). Use
`@barwise /impact` or `barwise lineage impact` to see which artifacts
would be affected by changing a specific model element.
