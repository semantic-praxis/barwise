/**
 * Reading SQL names and CREATE TABLE statements the way vendor dialects
 * write them (sql-import-reads-tables.spec.md, R1 to R3).
 *
 * The DDL importer matched every name as `"?(\w+)"?`. Measured over the
 * enterprise trial's fourteen DDL files, that read 30 of 30 tables from the
 * one ANSI file and 0 from each of the other thirteen: `CBS.PARTY`,
 * `CLARITY.[ZC_X]`, `IF NOT EXISTS regmart.party`, `CREATE OR REPLACE TABLE
 * MARKETPLACE.CORE.PARTY` and erp_bronze.sap.`MAT` all failed it.
 */

/**
 * One name part: bare, "double-quoted" (a doubled quote inside), [bracketed]
 * or `backticked`. Oracle and DB2 allow `$` and `#` in bare names.
 */
export const IDENT = String.raw`(?:"(?:[^"]|"")+"|\[[^\]]+\]|` + "`[^`]+`"
  + String.raw`|[A-Za-z_][\w$#]*)`;

/** A name qualified by up to two dots: `table`, `schema.table`, `db.schema.table`. */
export const QUALIFIED = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,2}`;

/** A name part without its quotes. */
export function unquote(part: string): string {
  const p = part.trim();
  if (p.startsWith('"') && p.endsWith('"')) return p.slice(1, -1).replace(/""/g, '"');
  if ((p.startsWith("[") && p.endsWith("]")) || (p.startsWith("`") && p.endsWith("`"))) {
    return p.slice(1, -1);
  }
  return p;
}

/**
 * The last part of a qualified name, unquoted: what a table is called
 * once its schema is set aside. `CBS.PARTY` and `regmart.party` are
 * `PARTY` and `party`. Quotes are respected, so a dot inside `[a.b]` is
 * part of the name.
 */
export function lastPart(qualified: string): string {
  const parts = [...qualified.matchAll(new RegExp(IDENT, "g"))].map((m) => m[0]);
  return unquote(parts[parts.length - 1] ?? qualified);
}

/** A comma-separated list of names, each unquoted: `a, [b], `c``. */
export function identifierList(list: string): string[] {
  return [...list.matchAll(new RegExp(IDENT, "g"))].map((m) => unquote(m[0]));
}

/** A CREATE TABLE statement found in the input. */
export interface CreateTableStatement {
  /** The table's name as written, qualified and quoted. */
  readonly qualifiedName: string;
  /** The last part of the name, unquoted. */
  readonly name: string;
  /** What is between the definition's outer parentheses. */
  readonly body: string;
}

/**
 * `CREATE [OR REPLACE] [GLOBAL|LOCAL] [TEMP|TEMPORARY|TRANSIENT|EXTERNAL]
 * TABLE [IF NOT EXISTS]`, up to the name. The trial's DDL generator keeps
 * a byte-identical copy to name the tables it expects (it may not import a
 * package); `parity.manifest.json` fails CI when the two disagree, which is
 * how its ground truth once invented `extra_N` names (PR #577 review).
 */
const CREATE_TABLE_PREFIX = String
  .raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:GLOBAL|LOCAL)\s+)?(?:(?:TEMP|TEMPORARY|TRANSIENT|EXTERNAL)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`;

/**
 * `<prefix> <name> (`. The body is found by balanced
 * parentheses from here, not by the first `);`, so table options after
 * the definition (`ENGINE=`, `PARTITION BY`, `WITH (...)`) are left out.
 */
const CREATE_TABLE = new RegExp(`${CREATE_TABLE_PREFIX}(${QUALIFIED})\\s*\\(`, "gi");

/** Any CREATE ... TABLE, readable or not: what R3 counts against. */
const ANY_CREATE_TABLE =
  /\bCREATE\s+(?:[A-Z]+\s+){0,3}?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)/gi;

/**
 * Every readable CREATE TABLE in the input, and the ones that are not:
 * a `CREATE TABLE x AS SELECT`, or a definition whose parentheses never
 * close, is named in `unread` rather than dropped.
 */
export function findCreateTables(input: string): {
  readonly tables: readonly CreateTableStatement[];
  readonly unread: readonly string[];
} {
  const code = blankNonCode(input);
  const tables: CreateTableStatement[] = [];
  const readAt = new Set<number>();
  for (const m of code.matchAll(CREATE_TABLE)) {
    const open = m.index! + m[0].length - 1;
    const close = matchingParen(code, open);
    if (close < 0) continue;
    readAt.add(m.index!);
    tables.push({
      qualifiedName: m[1]!,
      name: lastPart(m[1]!),
      body: input.slice(open + 1, close),
    });
  }
  const unread = [...code.matchAll(ANY_CREATE_TABLE)]
    .filter((m) => !readAt.has(m.index!))
    .map((m) => m[1]!);
  return { tables, unread };
}

/**
 * The statements the DDL importer does not read, counted by kind:
 * `CREATE INDEX`, `ALTER TABLE`, `CREATE VIEW` and the like. R3: they are
 * named in one warning rather than skipped without a word.
 */
export function otherStatements(input: string): Map<string, number> {
  const counts = new Map<string, number>();
  const kinds =
    /(?:^|;)\s*(CREATE\s+(?:OR\s+REPLACE\s+)?(?:UNIQUE\s+)?(?:INDEX|VIEW|SCHEMA|SEQUENCE|TRIGGER|PROCEDURE|FUNCTION|MATERIALIZED\s+VIEW|TYPE|DATABASE)|ALTER\s+TABLE|COMMENT\s+ON|INSERT\s+INTO|GRANT|DROP\s+\w+)\b/gim;
  for (const m of blankNonCode(input).matchAll(kinds)) {
    const kind = m[1]!.toUpperCase().replace(/\s+/g, " ").replace(/^CREATE OR REPLACE /, "CREATE ");
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return counts;
}

/**
 * The index of the `)` closing the `(` at `open`, or -1. Parentheses inside
 * a string literal or a quoted name do not count.
 */
function matchingParen(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") quote = c;
    else if (c === "[") quote = "]";
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The input with everything that is not SQL text blanked to spaces, offsets
 * kept: `--` and `/* ... *\/` comments, and the contents of string literals
 * (`'...'` with `''` escapes, and PostgreSQL `$tag$ ... $tag$` bodies). A
 * statement inside a comment or stored as data --
 * `VALUES ('CREATE TABLE ghost (id INT)')` -- is not a statement, and a `--`
 * inside a literal (`DEFAULT '--'`) is not a comment (PR #577 review). The
 * quotes themselves are kept, so `matchingParen` still sees a literal.
 * Quoted identifiers are skipped, not blanked: `"a--b"` is a name.
 */
function blankNonCode(input: string, { literals = true } = {}): string {
  const out = input.split("");
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  while (i < input.length) {
    const c = input[i]!;
    const next = input[i + 1];
    if (c === "-" && next === "-") {
      const end = input.indexOf("\n", i);
      const stop = end < 0 ? input.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = input.indexOf("*/", i + 2);
      const stop = end < 0 ? input.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === "'") {
      let j = i + 1;
      while (j < input.length && !(input[j] === "'" && input[j + 1] !== "'")) {
        j += input[j] === "'" ? 2 : 1;
      }
      if (literals) blank(i + 1, j);
      i = j + 1;
    } else if (c === "$" && DOLLAR_TAG.test(input.slice(i, i + 64))) {
      const tag = DOLLAR_TAG.exec(input.slice(i, i + 64))![0];
      const end = input.indexOf(tag, i + tag.length);
      if (literals) blank(i + tag.length, end < 0 ? input.length : end);
      i = end < 0 ? input.length : end + tag.length;
    } else if (c === '"' || c === "`" || c === "[") {
      const end = input.indexOf(c === "[" ? "]" : c, i + 1);
      i = end < 0 ? input.length : end + 1;
    } else {
      i++;
    }
  }
  return out.join("");
}

/**
 * The input with only its comments blanked, offsets kept: string literals
 * stay, because a column's DEFAULT and CHECK values are its content. The
 * DDL export writes a `-- NOTE(barwise)` line above a column, and a column
 * list split on commas glued that line to the column after it, which the
 * column reader then rejected -- every such column, its value type and its
 * fact type were dropped (barwise-dnm).
 */
export function blankComments(input: string): string {
  return blankNonCode(input, { literals: false });
}

/** A PostgreSQL dollar-quote opener: `$$` or `$body$`. */
const DOLLAR_TAG = /^\$[A-Za-z_]*\$/;

/**
 * PostgreSQL's reserved key words: PostgreSQL 18, Appendix C, every entry
 * whose PostgreSQL column begins "reserved", read 2026-12-11.
 */
const POSTGRES_RESERVED: ReadonlySet<string> = new Set([
  "all",
  "analyse",
  "analyze",
  "and",
  "any",
  "array",
  "as",
  "asc",
  "asymmetric",
  "authorization",
  "binary",
  "both",
  "case",
  "cast",
  "check",
  "collate",
  "collation",
  "column",
  "concurrently",
  "constraint",
  "create",
  "cross",
  "current_catalog",
  "current_date",
  "current_role",
  "current_schema",
  "current_time",
  "current_timestamp",
  "current_user",
  "default",
  "deferrable",
  "desc",
  "distinct",
  "do",
  "else",
  "end",
  "except",
  "false",
  "fetch",
  "for",
  "foreign",
  "freeze",
  "from",
  "full",
  "grant",
  "group",
  "having",
  "ilike",
  "in",
  "initially",
  "inner",
  "intersect",
  "into",
  "is",
  "isnull",
  "join",
  "lateral",
  "leading",
  "left",
  "like",
  "limit",
  "localtime",
  "localtimestamp",
  "natural",
  "not",
  "notnull",
  "null",
  "offset",
  "on",
  "only",
  "or",
  "order",
  "outer",
  "overlaps",
  "placing",
  "primary",
  "references",
  "returning",
  "right",
  "select",
  "session_user",
  "similar",
  "some",
  "symmetric",
  "system_user",
  "table",
  "tablesample",
  "then",
  "to",
  "trailing",
  "true",
  "union",
  "unique",
  "user",
  "using",
  "variadic",
  "verbose",
  "when",
  "where",
  "window",
  "with",
]);

/**
 * Snowflake's reserved and limited keywords ("Reserved & limited keywords"
 * in its SQL reference, read 2026-12-11). In Snowflake a quoted lower-case
 * name is case-sensitive, so a query must quote it too: the cost of naming a
 * table after a word the engine reserves.
 */
const SNOWFLAKE_RESERVED: ReadonlySet<string> = new Set([
  "account",
  "all",
  "alter",
  "and",
  "any",
  "as",
  "between",
  "by",
  "case",
  "cast",
  "check",
  "column",
  "connect",
  "connection",
  "constraint",
  "create",
  "cross",
  "current",
  "current_date",
  "current_time",
  "current_timestamp",
  "current_user",
  "database",
  "delete",
  "distinct",
  "drop",
  "else",
  "exists",
  "false",
  "following",
  "for",
  "from",
  "full",
  "grant",
  "group",
  "gscluster",
  "having",
  "ilike",
  "in",
  "increment",
  "inner",
  "insert",
  "intersect",
  "into",
  "is",
  "issue",
  "join",
  "lateral",
  "left",
  "like",
  "localtime",
  "localtimestamp",
  "minus",
  "natural",
  "not",
  "null",
  "of",
  "on",
  "or",
  "order",
  "organization",
  "qualify",
  "regexp",
  "revoke",
  "right",
  "rlike",
  "row",
  "rows",
  "sample",
  "schema",
  "select",
  "set",
  "some",
  "start",
  "table",
  "tablesample",
  "then",
  "to",
  "trigger",
  "true",
  "try_cast",
  "union",
  "unique",
  "update",
  "using",
  "values",
  "view",
  "when",
  "whenever",
  "where",
  "window",
  "with",
]);

/**
 * Amazon Redshift's reserved words ("Reserved words" in its database
 * developer guide, read 2026-12-11). Redshift began as a PostgreSQL fork but
 * keeps its own list: it reserves tag, timestamp, top, open and partition,
 * which PostgreSQL does not, and leaves window out.
 */
const REDSHIFT_RESERVED: ReadonlySet<string> = new Set([
  "aes128",
  "aes256",
  "all",
  "allowoverwrite",
  "analyse",
  "analyze",
  "and",
  "any",
  "array",
  "as",
  "asc",
  "authorization",
  "az64",
  "backup",
  "between",
  "binary",
  "blanksasnull",
  "both",
  "bytedict",
  "bzip2",
  "case",
  "cast",
  "check",
  "collate",
  "column",
  "constraint",
  "create",
  "credentials",
  "cross",
  "current_date",
  "current_time",
  "current_timestamp",
  "current_user",
  "current_user_id",
  "default",
  "deferrable",
  "deflate",
  "defrag",
  "delta",
  "delta32k",
  "desc",
  "disable",
  "distinct",
  "do",
  "else",
  "emptyasnull",
  "enable",
  "encode",
  "encrypt",
  "encryption",
  "end",
  "except",
  "explicit",
  "false",
  "for",
  "foreign",
  "freeze",
  "from",
  "full",
  "globaldict256",
  "globaldict64k",
  "grant",
  "group",
  "gzip",
  "having",
  "identity",
  "ignore",
  "ilike",
  "in",
  "initially",
  "inner",
  "intersect",
  "interval",
  "into",
  "is",
  "isnull",
  "join",
  "leading",
  "left",
  "like",
  "limit",
  "localtime",
  "localtimestamp",
  "lun",
  "luns",
  "lzo",
  "lzop",
  "minus",
  "mostly16",
  "mostly32",
  "mostly8",
  "natural",
  "new",
  "not",
  "notnull",
  "null",
  "nulls",
  "off",
  "offline",
  "offset",
  "oid",
  "old",
  "on",
  "only",
  "open",
  "or",
  "order",
  "outer",
  "overlaps",
  "parallel",
  "partition",
  "percent",
  "permissions",
  "pivot",
  "placing",
  "primary",
  "raw",
  "readratio",
  "recover",
  "references",
  "rejectlog",
  "resort",
  "respect",
  "restore",
  "right",
  "select",
  "session_user",
  "similar",
  "snapshot",
  "some",
  "sysdate",
  "system",
  "table",
  "tag",
  "tdes",
  "text255",
  "text32k",
  "then",
  "timestamp",
  "to",
  "top",
  "trailing",
  "true",
  "truncatecolumns",
  "union",
  "unique",
  "unnest",
  "unpivot",
  "user",
  "using",
  "verbose",
  "wallet",
  "when",
  "where",
  "with",
  "without",
]);

const NONE: ReadonlySet<string> = new Set();

/**
 * The words each dialect's DDL quotes. ANSI is the portable output, so it
 * quotes what any of the three engines reserves: the full SQL:2016 reserved
 * list is longer, and is not what these engines refuse. In PostgreSQL and
 * Redshift quoting a word needlessly costs nothing, since a quoted
 * lower-case name is the name a bare one folds to. MySQL, BigQuery and
 * Databricks quote with backticks, which this renderer does not write, so
 * they keep the plain-name rule alone (barwise-rck follow-up).
 */
const RESERVED_BY_DIALECT: Readonly<Record<string, ReadonlySet<string>>> = {
  ansi: new Set([...POSTGRES_RESERVED, ...REDSHIFT_RESERVED, ...SNOWFLAKE_RESERVED]),
  postgres: POSTGRES_RESERVED,
  redshift: REDSHIFT_RESERVED,
  snowflake: SNOWFLAKE_RESERVED,
};

/**
 * An identifier as DDL writes it: bare when it is a plain lower-case name
 * that `reserved` does not hold, double-quoted otherwise. With no set, only
 * the plain-name rule applies.
 */
export function quoteIdent(name: string, reserved: ReadonlySet<string> = NONE): string {
  if (/^[a-z_][a-z0-9_]*$/.test(name) && !reserved.has(name)) {
    return name;
  }
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * How the DDL export for `dialect` writes an identifier, in every clause
 * that names one: CREATE TABLE, its columns and keys, a routed UNIQUE or
 * CHECK, and the sample INSERTs. An entity named Order exported as
 * `CREATE TABLE order (`, which no engine runs (barwise-rck).
 */
export function identifierFor(dialect: string): (name: string) => string {
  // Own keys only: "constructor" is not a dialect, though a plain object has it.
  const reserved = Object.hasOwn(RESERVED_BY_DIALECT, dialect)
    ? RESERVED_BY_DIALECT[dialect]!
    : NONE;
  return (name) => quoteIdent(name, reserved);
}
