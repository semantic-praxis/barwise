# Barwise CLI

Command-line tool for ORM 2 modeling. Wraps the platform-independent
packages (`@barwise/core`, `@barwise/diagram`, `@barwise/llm`) into a
`barwise` binary.

## Installation

From the monorepo root:

```sh
npm run build
npm link --workspace=packages/cli
```

Or run directly without linking:

```sh
node packages/cli/dist/index.js <command>
```

## Commands

### validate

Run the validation engine on a model file and report diagnostics.

```sh
barwise validate model.orm.yaml
barwise validate model.orm.yaml --format json
barwise validate model.orm.yaml --no-warnings
barwise validate project.orm-project.yaml
```

Options:

- `--format <text|json>` -- output format (default: text)
- `--no-warnings` -- suppress warnings, show errors only

Given a `.orm-project.yaml` manifest, every domain model is validated
and the cross-domain project rules are run; diagnostics are prefixed
with their context. See [ORM_PROJECT_GUIDE.md](ORM_PROJECT_GUIDE.md).

Exit code 1 if there are validation errors.

### verbalize

Generate FORML natural-language readings for fact types and constraints.

```sh
barwise verbalize university.orm.yaml
barwise verbalize university.orm.yaml --fact-type "Student enrolls in Course"
barwise verbalize university.orm.yaml --format json
```

Options:

- `--format <text|json>` -- output format (default: text)
- `--fact-type <name>` -- verbalize a specific fact type only

### describe

Describe a model's domain context: entities, fact types, constraints,
and populations, as a summary or in full detail.

```sh
barwise describe university.orm.yaml
barwise describe university.orm.yaml --verbose
barwise describe university.orm.yaml --focus Student
barwise describe project.orm-project.yaml --domain catalog --json
```

Options:

- `--focus <name>` -- focus on a specific entity, fact type, or
  constraint type
- `--verbose` -- show full detail (all entities, fact types,
  constraints, populations) instead of the summary
- `--json` -- output as JSON instead of human-readable text
- `--domain <context>` -- for a project, describe only this one domain

Given a `.orm-project.yaml` manifest, every domain is described in
turn, each under a `== context ==` header (or as an array in JSON).

### schema

Generate a relational schema from the ORM model. Deprecated: use `export
--format ddl`. Its DDL is exactly what `barwise export --format ddl
--no-annotate --no-examples` prints, and the constraints DDL could not
express are reported on stderr the same way; `--output` writes the file and
no lineage manifest. `--format json` (the relational mapping as JSON) has no
replacement yet, so it prints no deprecation notice.

```sh
barwise schema university.orm.yaml
barwise schema university.orm.yaml --format json
barwise schema university.orm.yaml --output schema.sql
```

Options:

- `--format <ddl|json>` -- DDL SQL or JSON mapping (default: ddl)
- `--output <file>` -- write to file instead of stdout

### export

Export a model in any registered format. The target format is selected
with the required `--format` option.

```sh
barwise export model.orm.yaml --format ddl
barwise export model.orm.yaml --format ddl --output schema.sql
barwise export model.orm.yaml --format dbt --output dbt_project/
barwise export model.orm.yaml --format openapi --strict --no-annotate
```

Formats:

- `ddl` -- relational schema as SQL DDL
- `openapi` -- OpenAPI 3.0 specification
- `dbt` -- dbt model YAML and SQL files
- `avro` -- Avro schemas (`.avsc`)
- `norma` -- NORMA `.orm` XML
- `ossie` -- an Apache Ossie ontology document (YAML, version
  `0.2.0.dev0`); a comment block at its top names every construct the
  document could not carry (`docs/specs/ossie-ontology-format.spec.md`)

Options:

- `--format <name>` -- export format (required)
- `--output <path>` -- write to a file, or to a directory for
  multi-file formats like `dbt`; defaults to stdout
- `--no-annotate` -- exclude TODO/NOTE annotations
- `--strict` -- fail on validation errors
  (without it, the export goes ahead and records them: as a comment
  block in `ddl` output and in the `dbt` and `avro` text on stdout, but
  not in the files they write to a directory; and in `openapi` as
  `info.x-barwise-validation-errors`, so the file stays JSON)
- `--no-examples` -- exclude population example data
- `--dialect <name>` -- for `ddl`: the SQL dialect to write, one of
  `ansi` (the default), `snowflake`, `bigquery`, `postgres`, `mysql`,
  `redshift` or `databricks`. It decides which constraints are written
  as enforced clauses, which as informational ones (`NOT ENFORCED` or a
  comment), and which only as comments
  ([Dialects](IMPORT_EXPORT.md#dialects)). Any other value is refused.
- `--surrogate-keys` -- for `ddl` and `dbt`: give every table keyed
  on several columns a generated key (`<table>_key`, `VARCHAR(32)`, the
  hash `dbt_utils.generate_surrogate_key` computes), and make every
  reference to one a single column beside the natural columns it is
  hashed from. The natural key stays a UNIQUE (a combination test in
  dbt), the dbt model SQL computes each generated column, and no
  population rows are written, since barwise computes no hash. Refused
  for any other format.

When the format reports constraints it could not express (`ddl`, which
spills them per dialect; `openapi`, `avro` and `dbt`, which carry only
the relational schema; and `ossie`), `export` writes them to
stderr after the artifact: a heading with the count and format, then one
line per distinct verbalization, with `(xN)` when N specs share it: a
value type's own value constraint is reported once per column it
constrains, and two constraints can read alike, so N can mean N checks
to implement. Stdout and the exit code are unchanged, so
`barwise export ... | psql` still receives only the artifact. A project
export reports each domain as it is written, naming the domain.

Given a `.orm-project.yaml` manifest, `export` exports each domain (or
the one named with `--domain`). A project's
`settings.preferred_identifier_strategy` (`integer` or `uuid`) types
every primary key whose identifier declares no data type. The export
still marks such a key with a "Data type was not declared" TODO, which
names the strategy as the source of the type. Exporting a single
`.orm.yaml` never reads a project's settings: such keys export as `TEXT`.

### diagram

Generate an SVG diagram from the model.

```sh
barwise diagram university.orm.yaml
barwise diagram university.orm.yaml --output university.svg
barwise diagram project.orm-project.yaml --output diagrams/
barwise diagram project.orm-project.yaml --domain catalog --output catalog.svg
```

Options:

- `--output <path>` -- write SVG to a file (model) or directory (project)
- `--domain <context>` -- for a project, diagram only this one domain

Given a `.orm-project.yaml` manifest, `diagram` writes one SVG per
domain into the `--output` directory. With `--domain`, it instead
renders just the named domain as a single SVG.

### diff

Compare two ORM model files and report structural deltas.

A change to the model's own `namespace`, or to one alias its `imports`
bind, is reported as a `Model header` delta of its own: added, removed or
modified like any element. It changes no id and no pairing, only the IRIs
the model's elements expand to. `barwise merge` takes added and changed
ones and, as for every element, never acts on a removal. An alias the two
models bind to different contexts is refused: the base's shadows behind it
would come to name another context.

```sh
barwise diff old.orm.yaml new.orm.yaml
barwise diff old.orm.yaml new.orm.yaml --format json
barwise diff old.orm.yaml new.orm.yaml --no-synonyms
barwise diff old.orm.yaml new.orm.yaml --rename "fact-type:Customer places Order=Customer submits Order"
```

Options:

- `--format <text|json>` -- output format (default: text)
- `--no-synonyms` -- hide synonym/rename candidates
- `--matching <id-first|content>` -- how elements pair (default:
  id-first). Under id-first a shared id is the same element, so a
  rename that keeps the id is one change. Under content, ids say
  nothing and elements pair by name and content: use it for two models
  whose ids are unrelated but may coincide, such as two extractions
  numbered from one counter. `barwise merge` has no such option; see
  the capability matrix in the root `CLAUDE.md`.
- `--rename <kind>:<old>=<new>` -- pair an element renamed in an edit
  that also changed it, which the diff cannot recognize; `<kind>` is
  `object-type` or `fact-type`. Repeatable. A name either model does
  not hold, or an element already paired with another, is refused. The
  value splits at the first `=`, so an old name holding `=` is declared
  through MCP `diff_models` instead.

An object type or fact type that ids and names leave unpaired is paired
with the one element on the other side that says the same thing -- a fact
type by its players, role names and constraints; an object type by the
roles it plays, the subtype facts it is an end of, and a value type's
value constraint and data type -- and reported as a possible rename, with
the line "Possibly a rename: paired by what it says, not by its id or name."
Two different elements of one shape pair the same way, so such a pair is
rated no lower than the removal it stands in for.
It matters for two models whose ids are unrelated, such as two imports of
one schema; a rename within one file keeps its id and pairs by it. A shape
two elements share pairs nothing, an object type that plays no role and
ends no subtype fact is never paired this way, and an object type renamed
together with a fact type it plays in is not recognized; `--rename`
covers those.

With `--format json`, each delta carries `changes` (what changed, as
data) beside `changeDescriptions` (the same, as sentences). The shape is
the MCP `diff_models` tool's; docs/MCP.md shows an example and says how
constraints are paired. A recognized or declared rename carries
`pairedBy: "recognized"` or `"declared"`.

### merge

Merge an incoming model into a base model: the sibling of `diff`, the
same comparison read in the other direction.

```sh
barwise merge base.orm.yaml incoming.orm.yaml
barwise merge base.orm.yaml incoming.orm.yaml --output merged.orm.yaml
barwise merge base.orm.yaml incoming.orm.yaml --format json
```

The merge asks about each change before it writes anything, with the
same prompt and keys as `import transcript` onto an existing model: one
change at a time, breaking changes first, Enter taking yes for an
addition or a modification and no for a removal. A removal you meant is
a deliberate edit, not something a merge should infer. The prompts go to
stderr, so stdout still carries only the merged model.

`--yes` takes those defaults without asking. With no terminal (a pipe
or CI) and no `--yes`, the command refuses with exit 2 and writes
nothing. `q`, or the end of input, quits with exit 0 and writes
nothing.

Neither input file is modified. The merged model goes to stdout unless
`--output` names a file. If the merge produces structural errors,
nothing is written anywhere: under `--yes` the command exits 1, and in
the review it names them and asks whether to review again or quit, and
quitting there exits 1 -- a broken model on disk is worse than no model.
When every change is skipped, the base model is written as it was, so
output sent to a file is never left empty; an `--output` that names the
base itself is left untouched.

Merge never pairs elements by content. Its diff pairs by id and name
only, so a new element of the same shape as one in the base (a
`Supplier` beside a `Vendor`) is added beside it rather than folded
into it, which `barwise diff` would report as a possible rename.

An incoming file in format 2.0 that names elements it does not define
(a fragment that leaves its players to the base) and carries
`is_preferred` flags is refused, exit 1. Whom such a flag identifies
turns on the elements the fragment leaves out, so reading it cannot
place the flag; merging the rest would drop it without a word.
`barwise migrate` refuses the same file.

When the base or the incoming file is in a format before the current
one, each change reading it made beyond its format (a dropped or
resolved `is_preferred` flag) is named on stderr as a `Note:` line, in
the words `barwise migrate` prints.

Options:

- `--output <file>` -- write the merged model to a file instead of stdout
- `--format <yaml|json>` -- output format (default: yaml)
- `--yes` -- take the review's defaults without asking

### migrate

Rewrite `.orm.yaml` files in place as the current format (4.0), or
every domain of a project.

```sh
barwise migrate model.orm.yaml
barwise migrate shop.orm-project.yaml
barwise migrate --check models/*.orm.yaml
```

Every barwise build reads older files without this command: a 3.0 or 2.0
file loads, its ids replayed into 4.0's local names (a UUID becomes the
name the element's rule gives), and is written as 4.0 on its next save.
`migrate` does that rewrite for every named file at once, and says what
reading each one changed beyond the format. A 2.0 `is_preferred` flag that identifies
no entity type is dropped, and of two flags that name one entity type,
one is kept. Each is printed under its file; `barwise migrate --check`
prints them without writing anything, so you can see them before they are
resolved. Until a file is migrated, `barwise validate` and the editor name
its elements by their 4.0 ids, which the file does not state, and say so
once, at the top of the file.

Migrate a project's domains through its `.orm-project.yaml` rather than
one at a time. A shadow (an object type another domain owns) takes its
owner's 4.0 id, and a domain's own file cannot tell when the owner's id
took a suffix (`Order_Line_2`, because another type in that domain already
had `Order_Line`); alone, the shadow would name the other type. Given the
manifest, `migrate` reads every domain first and gives each shadow the id
its owner holds, then writes all the domains in one staged write. If any
domain cannot be migrated, none is written. A domain file named in the same
run as its manifest is migrated through the manifest only.

A 4.0 file can also leave an id to the load: a constraint, subtype fact or
objectification typed without one is given an id each time the file is
read, and nothing else can refer to it by that id until the file states
it. `migrate` writes those ids into such a file, each with the key it was
named from, where a save would put them, and changes nothing else in the
file; the editor's "Store ids" quick fix does the same for the open file. A 4.0 file that states every
id is left untouched.

This is one of the two commands that modify their inputs, with `rename`. A file before 4.0
is written from the model, so YAML comments and hand layout in it are not kept. For that
reason a file before 4.0 that holds a comment is refused unless `--drop-comments` is
given: a header comment can be the only place that says what depends on the file.
Copy what the comments say somewhere that survives (a `description`, or the
README that points at the file) before passing it. A file is not written, and is
reported, when it cannot be read or does not load, when its 4.0 form would
not load back, or when it
names elements it does not define (a fragment) and carries `is_preferred`
flags, which cannot be placed without the rest of the model. The rest are still migrated.
A file is also refused when `<file>.migrating` already exists beside it:
that is the staged copy an interrupted run left, and `migrate` neither
writes over it nor removes it. Remove it by hand and run again.

Exit codes: 0 when every file was migrated or already current; 1 under
`--check` when a file would be rewritten; 2 when any file could not be
migrated, `--format` is unknown, or commander rejects the command line
(an unknown option, say), as it does for every command.

Options:

- `--check` -- write nothing; exit 1 if any file would be rewritten
- `--drop-comments` -- rewrite a file before 4.0 even though it holds
  comments, which the rewrite loses
- `--format <text|json>` -- output format (default: text); json prints one
  record per file

### rename

Rename an object type, a fact type or a role, in a model file or across a
project.

```sh
barwise rename shop.orm.yaml --object-type Order --to Purchase
barwise rename shop.orm.yaml --fact-type "Customer places Order" --role-position 1 --to "is placed by"
barwise rename --project project.orm-project.yaml --domain crm --object-type Customer --to Client
```

In format 4.0 an element's id is its name, so a rename also gives the
element the id its new name gives (`Order` becomes `Purchase`), and every
id that embeds it follows: a renamed fact type's roles, populations and
instances, and, through a project, each shadow's id in the other domains.
Every reference to a changed id in the model files is rewritten, and each change is printed. So is
the lineage manifest (`.barwise/lineage.yaml`) beside each changed file:
the exports that model made name the new ids, in the same staged write.
Their model hash is left as it was, so `barwise lineage status` reports
them stale until they are re-exported. Exports made before format 4.0 are
left as they are. A
rename whose new id another element already holds is refused. A minted id,
such as a constraint's, is kept, and `barwise validate` reports one whose
element now says something else (`structural/stale-minted-name`). Beyond
the element's own name it rewrites its definition,
when the term is the element's alone and the new term is not already
defined, and the reference mode of each entity whose key the relational
mapper types from a renamed value type. Notes, aliases and other free text
are left as written. Given a project, the rename follows an owned object
type into its shadows in other domains, every domain's definitions, the
reference modes of the entity's copies, and both sides of each mapping
file, and writes exactly the files it changed.

It refuses, and writes nothing, when the element does not exist or a role
name is shared (name it by `--role-position`), when the new name or its
local name is already taken, when another element holds an id the rename
would give, when the element is a shadow (rename its
owner, through the project), when the rename would change which value type
keys an entity, when a project did not load cleanly, or when the file, or
any domain of the project, is not at the current format (run `barwise
migrate` on it first, which reports what migrating it changes). A model file that
declares a `domain_context` gets a warning: if it is a project's domain,
rename through `--project` so its shadows and mapping files follow.

This is one of the two commands that modify their inputs, with `migrate`.
Every changed file is staged before any is replaced, so a failure while
staging changes nothing. If replacing them fails part-way (a full disk,
a permission change), it exits 2 and the json output's `files` and
`changes` name what was already replaced. Files are written from the
model, so YAML comments in a rewritten file are lost, as with `migrate`.

Exit codes: 0 when the rename was written; 1 under `--check` when a file
would be rewritten; 2 when the rename was refused, a file could not be
read, `--format` is unknown, or the write failed. A command line commander
itself rejects (an unknown option, an option missing its value) exits 2,
as it does for every command.

Options:

- `--object-type <name>` or `--fact-type <name>` -- the element to rename
- `--role <name>` or `--role-position <n>` -- with `--fact-type`, the role
  to rename (positions count from 0)
- `--to <name>` -- the new name (required)
- `--project <manifest>` and `--domain <context>` -- rename through a
  project, in place of a model file
- `--check` -- write nothing; exit 1 if any file would be rewritten
- `--format <text|json>` -- output format (default: text)

### review

Review a model's semantic quality using an LLM. Distinct from
`validate`, which checks structural rules deterministically: review
returns advice, and advice can be wrong.

```sh
barwise review model.orm.yaml
barwise review model.orm.yaml --focus Customer
barwise review model.orm.yaml --format json
```

Requires an LLM provider, configured the same way as
`import transcript` (see below).

`review` always exits 0 when the review completes, whatever it says. It
is deliberately not a CI gate: failing a build on model-generated
suggestions would put an LLM in your merge path, where a bad day for
the provider becomes a red build for everyone. To gate on review
output, pipe `--format json` through `jq` and decide your own policy.

Options:

- `--focus <name>` -- review only this entity or fact type
- `--provider <anthropic|openai|ollama>` -- auto-detects from env vars if omitted
- `--model <model>` -- model override for the provider
- `--api-key <key>` -- **removed.** Supplying it exits 2; set
  `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the environment instead. A key
  in argv reaches shell history, CI logs and `/proc/<pid>/cmdline`
  (`docs/specs/keyless-model-access.spec.md`).
- `--base-url <url>` -- Ollama server URL
- `--format <text|json>` -- output format (default: text)

### gym

The modeling gym: practice exercises with deterministic feedback. Three
subcommands: `list`, `show`, and `check`.

```sh
barwise gym list
barwise gym show customer-order
barwise gym check customer-order my-model.orm.yaml
barwise gym check customer-order my-model.orm.yaml --emit-misses deck.txt
```

`gym list` lists the packaged exercises with their skill transitions.
`gym show <id>` prints an exercise's brief, reading, and starter model
path. `gym check <id> <candidate>` evaluates a candidate model against
the exercise's rubric: the evaluator is deterministic, and a failed
check emits miss cards in the Anki deck import format plus a hint and a
suggested next step.

Options:

- `--format <text|json>` -- output format for `list` and `check`
  (default: text)
- `--catalog <dir>` -- load exercises from this directory instead of
  the packaged catalog
- `--emit-misses <file>` -- (`check` only) also write the miss-card
  deck file to this path
- `--no-state` -- (`check` only) skip the session log and miss-card
  copy in the state directory

By default `check` appends a session-log line and, on failure, a
miss-card copy under the learner's state directory
(`$XDG_STATE_HOME/barwise/`, fallback `~/.local/state/barwise/`).

`check` exits 1 when any rubric check fails.

### history

Show a model's semantic change history from git: the file's revisions
are walked newest first, and each adjacent pair is rendered as semantic
deltas via the diff engine rather than as text hunks.

```sh
barwise history model.orm.yaml
barwise history model.orm.yaml --limit 5
```

Options:

- `--limit <n>` -- walk only the newest n revisions (default: 20)

Renames are followed. When the file on disk differs from HEAD, an
extra `working tree (uncommitted)` section leads the output. A
revision that predates the current schema is reported as unreadable
rather than failing the walk. A file with no git history exits 1.

### project

Scaffold and manage multi-domain projects. A project ties several
`.orm.yaml` domain models together through a `.orm-project.yaml`
manifest and `.map.yaml` context mappings. For the full workflow, see
[ORM_PROJECT_GUIDE.md](ORM_PROJECT_GUIDE.md).

`project init` creates an empty project with the standard layout:

```sh
barwise project init "Sales Warehouse"
barwise project init "Sales Warehouse" --dir ./warehouse
```

`project split` cuts a monolithic model into one file per bounded
context, plus suggested context mappings for any object type shared
across a seam:

```sh
# Generate a starter config listing every object type.
barwise project split model.orm.yaml --scaffold-config \
  --domains catalog,auctions,payments,parties > split.yaml

# Edit split.yaml, then run the split.
barwise project split model.orm.yaml --config split.yaml --out ./project
```

Options:

- `--config <path>` -- split config YAML (`projectName` and a
  `domains` map of context to object type names)
- `--out <dir>` -- directory to write the project into (default: `.`)
- `--scaffold-config` -- print a starter config instead of splitting
- `--domains <list>` -- comma-separated contexts (with `--scaffold-config`)
- `--force` -- overwrite target files that already exist. Without it the
  split refuses, before writing anything, when the manifest or any domain
  or mapping file it would write is already there.

Object types not listed in the config are given a home by inference
from the fact types that use them. The split reports every inferred
home, dropped cross-domain constraint, and generated mapping as a
warning to review.

### import model

Import an ORM model from a text-based interop format.

```sh
barwise import model schema.sql --format ddl
barwise import model api.yaml --format openapi --output model.orm.yaml
barwise import model flights.ontology.yaml --format ossie
```

Options:

- `--format <ddl|openapi|sql|norma|ossie>` -- source format (required).
  The directory formats are their own subcommands (`import dbt`,
  `import typescript`, `import java`, `import kotlin`), and naming one
  here says so.
  `ossie` reads an Apache Ossie ontology document at version
  `0.2.0.dev0` and refuses any other version; each construct it cannot
  carry is a warning (`docs/specs/ossie-ontology-format.spec.md`), and so
  is each field the pinned schema does not define
  (`docs/specs/ossie-unknown-fields.spec.md`)
- `--output <file>` -- write .orm.yaml to file instead of stdout
- `--yes` -- when `--output` names an existing model, take the review's
  defaults without asking (below)
- `--name <name>` -- model name (defaults to filename)
- `--infer-references` -- read a column with no declared foreign key
  as a reference when it is named after exactly one other table's single
  key column (`site_id`, `SiteId`, `site_site_id`; the table in either
  number) and has that key's type. Each inference is a warning, so it can
  be checked. A key column is never inferred, only reported, and a
  column that matches two tables infers nothing. Off by default: it is
  for warehouse schemas that write no FOREIGN KEY
  (`docs/specs/reference-inference.spec.md`). Accepted with `--format ddl` only; any other
  format is refused with exit 1.

The import summary (element counts, confidence, warnings) goes to
stderr, keeping stdout a clean pipe for the YAML.

Every import, this one and each below but `import batch` (which writes
new files under `--output-dir`), merges into an `--output` that
already holds a model instead of replacing it, and asks about each
change before it writes anything, one at a time, the way `git add -p`
does. Breaking changes come first, then caution, then safe. Each prompt
reads `Apply this change [Y,n,a,d,q,?]?`:

- `y` applies the change and `n` skips it. Enter takes the default,
  which is yes for an addition or a modification and no for a removal
  (the prompt then reads `[y,N,a,d,q,?]`).
- `a` applies this change, even when it is a removal, and every
  remaining addition and modification; each remaining removal is still
  asked about.
- `d` skips every remaining change.
- `q`, or the end of input (Ctrl-D), quits and writes nothing.
- `?` prints this list.

A removal is something the file has and the import did not find, such
as a table you added by hand, so its default is to keep it. If the
changes you accepted would leave structural errors, the command names
them and asks whether to review again, with your answers as the new
defaults, or quit; quitting there writes nothing and exits 1.

`--yes` skips the questions and takes the defaults: every addition and
modification, no removal. Before the import runs, two cases refuse and
leave the file as it is: a file that does not read as a model (exit 1),
and a merge with no terminal (a pipe or CI) and no `--yes` (exit 2), so
a script never waits on a prompt. Under `--yes`, a merge that would
leave structural errors writes nothing and exits 1, as `barwise merge`
does. When the import changes nothing, or every change is skipped, the
file is left alone and the command exits 0.

### import norma

Import an ORM model from a NORMA `.orm` XML file. A shortcut for
`import model --format norma`.

```sh
barwise import norma legacy.orm --output model.orm.yaml
```

Options:

- `--output <file>` -- write .orm.yaml to file instead of stdout
- `--yes` -- when `--output` names an existing model, take the review's
  defaults without asking (see `import model`)
- `--name <name>` -- model name (defaults to filename)

### import dbt

Import an ORM model from a dbt project directory.

```sh
barwise import dbt ./dbt_project --output model.orm.yaml
```

Options:

- `--output <file>` -- write .orm.yaml to file instead of stdout
- `--yes` -- when `--output` names an existing model, take the review's
  defaults without asking (see `import model`)
- `--name <name>` -- model name (defaults to directory name)

The SQL dialect is detected from the `DBT_TARGET_TYPE` (or
`DBT_ADAPTER`) environment variable and the dbt profiles in the home
directory.

### import sql

Import an ORM model from raw SQL files: a single file or a directory
of `.sql` files.

```sh
barwise import sql schema.sql
barwise import sql ./migrations --dialect postgres --output model.orm.yaml
```

Options:

- `--output <file>` -- write .orm.yaml to file instead of stdout
- `--yes` -- when `--output` names an existing model, take the review's
  defaults without asking (see `import model`)
- `--name <name>` -- model name (defaults to filename/dirname)
- `--dialect <dialect>` -- SQL dialect: `ansi`, `snowflake`,
  `bigquery`, `postgres`, `mysql`, `redshift`, or `databricks`. Any
  other value is refused with exit 1.
- `--infer-references` -- read a column with no declared foreign key
  as a reference when it is named after exactly one other table's single
  key column (`site_id`, `SiteId`, `site_site_id`; the table in either
  number) and has that key's type. Each inference is a warning, so it can
  be checked. A key column is never inferred, only reported, and a
  column that matches two tables infers nothing. Off by default: it is
  for warehouse schemas that write no FOREIGN KEY
  (`docs/specs/reference-inference.spec.md`).

When the input declares tables, each `CREATE TABLE` becomes an entity,
through the same reader as `import ddl`. A table the queries mention
but no statement declares is named in a warning, not invented. Input
with no `CREATE TABLE` at all (query files only) falls back to mining
tables and joins from the queries.

### import typescript / java / kotlin

Import an ORM model from a code project directory. The importer runs a
language server over the project to extract types deterministically --
no LLM involved.

```sh
barwise import typescript ./my-app --output model.orm.yaml
barwise import java ./service --lsp-command jdtls
barwise import kotlin ./service
```

Options:

- `--output <file>` -- write .orm.yaml to file instead of stdout
- `--yes` -- when `--output` names an existing model, take the review's
  defaults without asking (see `import model`)
- `--name <name>` -- model name (defaults to directory name)
- `--lsp-command <cmd>` -- custom LSP command (e.g.
  `typescript-language-server --stdio`, `jdtls`,
  `kotlin-language-server`)

### import transcript

Extract an ORM model from a transcript using an LLM provider.

```sh
barwise import transcript meeting-notes.md --output model.orm.yaml
barwise import transcript notes.txt --provider openai --model gpt-4o
barwise import transcript notes.txt --provider ollama --base-url http://localhost:11434
```

Options:

- `--output <file>` -- write .orm.yaml to file instead of stdout
- `--provider <anthropic|openai|ollama>` -- LLM provider (auto-detects
  from env vars if omitted)
- `--model <name>` -- model override for the LLM provider
- `--api-key <key>` -- **removed.** Supplying it exits 2; set
  `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the environment instead. A key
  in argv reaches shell history, CI logs and `/proc/<pid>/cmdline`
  (`docs/specs/keyless-model-access.spec.md`).
- `--base-url <url>` -- Ollama server URL (ollama provider only)
- `--name <name>` -- model name (defaults to filename)
- `--no-annotate` -- skip TODO/NOTE annotations in output
- `--samples <n>` -- extract n times (2 to 5; 1 is the plain import)
  and report where the runs disagree as ambiguities. The model written is
  the run that agrees most with the others. Multiplies the model cost by n.
- `--alternatives` -- also report one alternative framing at the top
  structural fork
- `--trail` -- write a `<model>.trail.json` reasoning-trail file beside
  the model; needs `--output`, and without it no trail is written
- `--yes` -- when `--output` names an existing model, take the review's
  defaults without asking (see `import model`)

Provider auto-detection checks environment variables in order:

1. `ANTHROPIC_API_KEY` set -- uses Anthropic (Claude)
2. `OPENAI_API_KEY` set -- uses OpenAI
3. Neither set -- uses Ollama (local, no key required)

When `--output` names an existing model, the extraction merges into it
through the review described under `import model`. The file is read,
and a merge that cannot ask refused, before any model call, so a script
never pays for an extraction it cannot write. When the extraction
changes nothing, or every change is skipped, `--trail` is still
written.

### import batch

Run every `.md` transcript in a directory through one or more LLM
models -- one output file per transcript-model combination, named
`<transcript>-<model-slug>.orm.yaml`.

```sh
barwise import batch ./transcripts --model claude-haiku-4-5
barwise import batch ./transcripts --model gpt-4o --model claude-haiku-4-5 \
  --output-dir ./results
```

Options:

- `--model <models...>` -- LLM model names to use, repeatable (required)
- `--provider <anthropic|openai|ollama>` -- auto-detects from env vars
  if omitted
- `--api-key <key>` -- **removed.** Supplying it exits 2; set
  `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in the environment instead. A key
  in argv reaches shell history, CI logs and `/proc/<pid>/cmdline`
  (`docs/specs/keyless-model-access.spec.md`).
- `--base-url <url>` -- Ollama server URL
- `--no-annotate` -- skip TODO/NOTE annotations in output
- `--output-dir <dir>` -- write outputs to a different directory
  (defaults to the input directory)

A summary table of element counts per combination is printed at the
end. Exit code 1 if any combination fails; the rest still run.

### analyze

Analyze a repository to extract business rules and constraints: profile
it, pick the detected deterministic importer, and write the extracted
model.

```sh
barwise analyze MyOrg/MyRepo --profile-only
barwise analyze MyOrg/MyRepo --ref v2.0.0 --output model.orm.yaml
barwise analyze ./local-checkout --domain billing
```

The argument is a GitHub repository (`owner/name`, cloned via the
authenticated GitHub CLI) or a local directory, which is analyzed in
place with no clone and no auth. Without `--profile-only`, the detected
code importer runs over the detected domain scope and the model goes to
stdout or `--output`. A repository with no detectable deterministic
import format is an error -- use `barwise import transcript` with an
LLM provider instead.

Options:

- `--profile-only` -- show the repository profile (language, framework,
  build system, domain paths) without running the full analysis
- `--ref <ref>` -- branch, tag, or commit to analyze
- `--depth <depth>` -- clone depth, 0 for a full clone (default: 1)
- `--domain <name>` -- model name for the extracted domain
- `--output <file>` -- write the extracted .orm.yaml here (default:
  stdout)
- `--format <text|json>` -- profile output format (default: text)

### lineage

Lineage tracking and staleness detection over the manifest that
`barwise export` maintains beside the model. Three subcommands:
`status`, `impact`, and `show`.

```sh
barwise lineage status model.orm.yaml
barwise lineage impact model.orm.yaml --element "Customer"
barwise lineage show model.orm.yaml --format json
```

`lineage status` compares the current model against the manifest and
lists stale and fresh artifacts. `lineage impact` reports which
exported artifacts depend on a model element -- the impact analysis in
the capability matrix. `lineage show` prints the manifest itself.

Each export records the model elements its artifact was built from:
the DDL, dbt, OpenAPI and Avro formats trace through the relational
mapping, and NORMA lists the model's own elements. An export in a
format that records nothing still writes its manifest entry, but warns
that `lineage impact` cannot see that artifact.

One manifest serves every model in its directory (`project init` puts
all domains in one `domains/` directory), so each export records the
model file it came from, and `status` and `impact` read only the named
model's exports. An export written before exports recorded their model
belongs to the model if it is the only `.orm.yaml` in the directory, and
otherwise to the model that holds every element it lists and owns at least
one (a shadow type that `project split` leaves does not own). The next
`barwise export` from that model records all of them, and says which on
stderr. A copy of the model in the same directory would claim them too,
and whichever exports first keeps them (barwise-wcg.t0i). An export that
writes over another model's artifact path says so: that model's lineage no
longer lists it.

A manifest written before format 4.0 (`version: 1`) names elements by
3.x ids. Each of its exports reads stale, with the reason "ids changed
to 4.0", until it is re-exported, and the next export upgrades the
manifest to `version: 2` and keeps the others marked. `lineage impact`
lists such exports when they name no id the element is known by, rather
than leaving them out, since they may depend on it under its old id.
Given a 3.x model file, `impact` also finds an element by the id that file
states. When the model does not load, `impact` says so (`modelDidNotLoad`
with `--format json`), since the id is then read as a 4.0 id. A 3.x id the
file stated for more than one element is reported as naming each of them:
exports written under 3.x ids are not matched by it, while exports written
under 4.0 ids still match the element that holds it now.

`status` exits 1, as it does for a stale artifact, on two kinds of export
it cannot check:

- one that names no model and that this model does not own, in a
  directory with other models: another domain's export not re-exported
  since this change, one with no recorded elements, or one listing an
  element the model no longer has. Upgrading a shared directory can turn
  one CI run red until each model exports once; an entry whose model is
  gone is removed from `.barwise/lineage.yaml` by hand.
- one naming a model file that no longer exists, because the model was
  renamed or moved; re-export it from the model where it now lives.
  `impact` reads such an export, since it is likely the renamed model's.

With `--format json`, `status` prints the report (`staleArtifacts`,
`unattributedArtifacts`, `orphanedArtifacts`) and exits 0, as it always
has; a gate on the JSON reads those fields.

A model with no artifacts of its own prints that, rather than that all are
fresh. `show` prints each export's model, and the model that exported last.

Options:

- `--element <element>` -- (`impact` only) the element to analyze, by id
  or by the name of an object type or fact type (required). An id wins
  over a name; a name more than one element has, or a reference no
  element has, is refused with exit 1 rather than reported as having no
  impact. An id that only an export recorded (an element since deleted)
  is still read.
- `--format <text|json>` -- output format (default: text)

With no manifest present, `status` and `show` say so and point at
`barwise export`. `status` exits 1 when any artifact is stale, which
makes it usable as a CI gate.

### query

Run a deterministic symbolic query against an ORM model. Answers precise
structural questions -- what entities exist, what fact types an entity
participates in, what constraints apply, how two entities connect --
without any LLM inference.

```sh
barwise query model.orm.yaml entities
barwise query model.orm.yaml entity Customer
barwise query model.orm.yaml fact-type "Customer places Order"
barwise query model.orm.yaml fact-types-of Customer
barwise query model.orm.yaml constraints-of Order
barwise query model.orm.yaml subtypes-of Person transitive
barwise query model.orm.yaml path Customer Product
barwise query model.orm.yaml stats --json
```

The query is one line: a command keyword followed by arguments. Names
containing spaces are double-quoted (the shell may quote them for you).

Commands:

| Command                               | Answers                                       |
| ------------------------------------- | --------------------------------------------- |
| `entities [entity\|value]`            | All object types, optionally filtered by kind |
| `fact-types [<arity>]`                | All fact types, optionally filtered by arity  |
| `constraints [<type>]`                | All constraints, optionally filtered by type  |
| `entity <name>`                       | Full detail for one entity                    |
| `fact-type <name>`                    | Full detail for one fact type                 |
| `fact-types-of <entity>`              | Fact types an entity participates in          |
| `related-to <entity>`                 | Entities sharing a fact type with the entity  |
| `constraints-of <name>`               | Constraints touching an entity or fact type   |
| `subtypes-of <entity> [transitive]`   | Direct (or transitive) subtypes               |
| `supertypes-of <entity> [transitive]` | Direct (or transitive) supertypes             |
| `mandatory-roles [<entity>]`          | Mandatory roles, optionally for one entity    |
| `path <entityA> <entityB>`            | Shortest fact-type path between two entities  |
| `stats`                               | Element counts for the model                  |

Options:

- `--json` -- output the structured `QueryResult` as JSON instead of
  human-readable text

A malformed query exits with code 1; a well-formed query against a
missing element prints a "not found" message and exits 0.

### prompt

Prompt evaluation for the LLM surfaces: dev tooling over the eval
suite, the score history, and the shipped prompt artifacts. Eight
subcommands: `eval`, `score`, `schema`, `artifact`, `run`, `history`,
`rescore`, `compare`.

```sh
barwise prompt eval --suite packages/promptlab/evals/suite.yaml --split dev --repeat 3
barwise prompt score --case enrollment-1 --extraction payload.json
barwise prompt schema --surface review
barwise prompt artifact --provider anthropic --model claude-haiku-4-5
barwise prompt run notes.md --artifacts ./candidates
barwise prompt history --suite packages/promptlab/evals/suite.yaml --format json
barwise prompt rescore --payloads eval-payloads/20260828-1647 --baseline before.json
barwise prompt compare --suite packages/promptlab/evals/suite.yaml --a 13 --b 9
```

With no `--suite`, every subcommand reads the packaged suite, which is
compiled into the CLI, so a downloaded CLI needs nothing beside it. That
copy has no history file: `eval` scores and prints but records nothing,
and `history` and `compare` refuse. A suite named with `--suite` keeps
its history in `history.jsonl` beside the manifest; in a barwise
checkout that is `packages/promptlab/evals/suite.yaml` (barwise-fke).

- `eval` -- run the eval suite against a live provider and record the
  scores. Options: `--suite <manifest>`, `--provider`, `--model`,
  `--base-url`, `--artifacts <dir>`,
  `--artifact-version <version|default>`, `--repeat <n>`
  (default: 1), `--concurrency <n>` (default: 1 -- cases run as
  parallel chains, repeats within a case stay serial, and the run's
  first call completes alone to warm the prompt cache),
  `--split <train|dev>`, `--max-tokens <n>`,
  `--save-payloads <dir>` (written as each case finishes, so a crash
  late in a sweep keeps the earlier cases' payloads),
  `--context-window <n>` (ollama only),
  `--format <text|json>`, `--verbose`, `--no-history`,
  `--force-history`.
- `score` -- score one saved extraction payload against an eval case
  (the DSPy optimizer lane's metric entry point). Options: `--case
  <id>` (required), `--extraction <file>` (required), `--suite
  <manifest>`.
- `schema` -- print the structured-output JSON Schema for a surface.
  Options: `--surface <extraction|review>` (default: extraction).
- `artifact` -- print the prompt artifact a given target would actually
  resolve, offline, no API key needed. Options: `--surface`,
  `--provider`, `--model`, `--artifacts <dir>`,
  `--artifact-version <version|default>`, `--format
  <text|json>`. It says on stderr whether a variant matched, the
  default fell through, or a version was forced, and prints the
  version and prompt hash so a call-log row can be joined back to a
  readable prompt.
- `run` -- send a prompt artifact once against a live model and print
  the raw answer, unshipped candidates included. Options: `--surface`,
  `--artifacts <dir>`, `--provider`, `--model`, `--base-url`. Takes a transcript file for extraction or a
  `.orm.yaml` for review.
- `history` -- show the suite's recorded eval scores. Options:
  `--suite <manifest>` (required in effect: the packaged suite has no
  history), `--format <text|json>`.
- `rescore` -- score a recorded round's saved payloads under the current
  build, which is how a scorer change is judged. Options:
  `--payloads <dir>` (required, searched recursively),
  `--baseline <file>` (an earlier `--format json` result, to diff
  against), `--suite <manifest>`, `--format <text|json>`. It crosses
  suite versions deliberately -- the question is what a round _would_
  score under today's rules -- and reports both versions. It fails
  rather than skips on a payload whose case the manifest does not
  declare, and refuses a diff whose two sides cover different payloads,
  because either would report a count smaller than the round it names.
- `compare` -- compare two recorded history rows, with the resolvability
  verdicts that were previously computed by hand. Options: `--a <index>`
  and `--b <index>` (required, 1-based into `prompt history`),
  `--suite <manifest>`, `--format <text|json>`. Deltas read as _b minus
  a_. It refuses rows from different suite versions: a bump changes what
  a score means, which is exactly what the version field records
  (barwise-893, docs/specs/recorded-evidence-commands.spec.md).

`--artifacts <dir>` loads unshipped `.prompt.yaml` candidates and is
deliberately confined to this lane: `eval`, `artifact`, and `run`
accept it; the production commands (`import transcript`, `review`) do
not and must not. Production resolves over the built-in artifacts
alone, which is what keeps every recorded `promptHash` recoverable --
trying a candidate against a live model is what `prompt run` is for
(see `docs/specs/artifact-resolution-parity.spec.md`).

`--artifact-version` (on `eval` and `artifact`) selects within that
candidate set by name instead of by provider/model match, and
`default` names the surface's default prompt -- so a
default-versus-variant comparison can hold the model fixed, which
previously required shadowing the builtins with match-less copies
(barwise-882). An unknown version fails before any call, naming the
versions that exist.

### llm-usage

Summarise the LLM call log: calls, tokens, latency percentiles, and
(given rates) cost, grouped by the model that actually answered.

```sh
barwise llm-usage
barwise llm-usage --rates rates.json
barwise llm-usage --log calls.jsonl --format json
```

Options:

- `--log <file>` -- call log to read (defaults to the configured path)
- `--rates <file>` -- JSON of per-model rates per million tokens, e.g.
  `{"claude-haiku-4-5": {"input": 1, "output": 5}}`
- `--format <text|json>` -- output format (default: text)

Recording is opt-in via `BARWISE_CALL_LOG`: unset is off, `1`/`true`
writes `$XDG_STATE_HOME/barwise/calls.jsonl`, any other value is used
as the path. With no log configured or none written yet, the command
says so and exits 0. No rates ship with barwise -- a stale price
produces a confidently wrong number, which is worse than none -- so
cost appears only when `--rates` is passed.
