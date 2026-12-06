#!/usr/bin/env node
/**
 * Where the tree still shows a model that a change removed
 * (docs/specs/retired-example-removal.spec.md, "What counts as describing
 * it?").
 *
 * Deleting a model's files does not delete what was written about it: a
 * spec that quotes one of its readings, a test built from two of its
 * types, a comment naming one of its pictures. A search for the model's
 * name finds none of those, and an author's list of them was found
 * incomplete by every review it was given. So this takes the removed
 * files from git, at a commit that still has them, derives seven lists
 * from them, and prints every line outside the removed files that matches
 * one. Two people who run it with the same revisions read the same lines.
 *
 * "Removed" is every path in the tree of `--from` that the tree of `--to`
 * lacks. A removed file named `*.orm.yaml` is a model and feeds rules 1 to
 * 6; every removed file feeds rule 7. A line is a candidate when it holds:
 *
 *   1  a compound object type name (an inner capital or an underscore),
 *      as a whole word; or, for a name with an inner capital, its
 *      snake_case form, alone or at the start of a longer snake_case
 *      identifier (FooBar gives foo_bar, and foo_bar_id);
 *   2  a fact type id, as a whole word;
 *   3  the first eight hexadecimal characters of a GUID in a role id, in
 *      either case: the tree quotes them cut short, so whole GUIDs miss;
 *   4  one player of a fact type, with a different player of the same
 *      fact type on that line or within three lines either side (in a
 *      `.jsonl` file, on that line: a line there is a whole record). A
 *      name may carry one trailing digit, which is how prose numbers two
 *      roles. A subtype and its supertype are such a pair. A fact type
 *      whose roles are all played by one type has one name, an ordinary
 *      word alone, so for it the line holds the name twice and the words
 *      of one of its readings between the placeholders;
 *   5  a reading with its players filled in, with and without the hyphen
 *      of a hyphen-bound reading, in any case and with any whitespace
 *      between the words, a line break included;
 *   6  a reading template as written, when no model that stays uses the
 *      same one; or such a template with its first or its last
 *      placeholder left off; or its words between two placeholders, when
 *      they are two or more;
 *   7  the base name of a removed file, when no file that stays has the
 *      same one, or the last two components of a removed directory's
 *      path.
 *
 * "Stays" is present at both revisions. A file the change itself adds
 * exempts nothing: the fixture written to replace a removed model is the
 * likeliest place for one of its templates to be copied to. For the same
 * reason a model that stays exempts a template only when it holds it at
 * both revisions.
 *
 * WHAT THIS CANNOT DO. It is a floor under a reader's judgment, not a
 * substitute for it. Whether a line describes a model is decided by
 * someone who knows the model; each of these rules was added after a
 * review found a line the rules of the day passed over, and the next such
 * line is not here yet. It reads lines of text and opens no image. It
 * cannot tell a description from a coincidence, so an unrelated model
 * with two of the same type names keeps it at exit 1 for good. It prints
 * where, never what: path, line and rule, with no matched word, so its
 * output can be pasted where the removed model's words must not go. And
 * once no commit in the clone holds the removed files it cannot answer at
 * all, and says so.
 *
 * It holds no word of any model. Everything it searches for comes from
 * the revisions it is given, which is what lets it be committed to a tree
 * the model was removed from.
 *
 * Two gaps a review found and no rule closes yet. A removed directory is
 * searched by the last two components of its path, so a line that gives
 * its own name alone, or under a different parent, is not a candidate.
 * And rule 4 pairs the players of a fact type with each other, not with
 * an entity type that objectifies it, so a line naming that entity with
 * one player is not a candidate unless the entity plays a role itself.
 *
 *   node scripts/removed-model-traces.mjs --from <commit id> [--to <rev>]
 *                                         [--search <rev> | --worktree]
 *
 *   --from      a commit that still has the files. A commit id, not a
 *               branch name: a branch moves, and one that is behind in
 *               another clone adds an earlier removal's files to the
 *               lists. The id is printed first so a record shows which.
 *   --to        the change that removed them (default HEAD).
 *   --search    the tree to search, outside the removed paths (default:
 *               that of --to). Giving --from's id here is each rule's
 *               count before anything was reworded, and a rule that finds
 *               nothing there is broken until shown otherwise.
 *   --worktree  search the tracked files as they are on disk instead, for
 *               use while rewording. Counts that are reported are read
 *               from commits.
 *
 * Models are read as YAML and not through core's loader: a script that
 * needs `dist` passes locally and fails in a fresh checkout. The keys are
 * the same in every layout the tree holds (orm_version 1.0 to 4.0).
 *
 * Exit 0 no candidate, 1 at least one, 2 could not answer
 * (docs/adr/gate-refusal-contract.md). It refuses, with no result
 * printed, when a revision names no commit, when --from is a name and
 * not a commit id, when nothing is removed
 * between the two, when a removed model is not valid YAML, and when a
 * removed model lacks a key read here; and when git fails or lists
 * nothing, as every gate does. A model that STAYS and cannot be read is
 * not a refusal, since the tree keeps deliberately broken fixtures: it
 * gives rule 6 no templates and is named in the output.
 *
 * A report, not a gate. No npm script, hook or CI step runs it.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join, posix } from "node:path";
import { parse } from "yaml";
import { opt } from "./lib/args.mjs";
import { uncommittedPaths } from "./lib/changed-class.mjs";
import { gitAt } from "./lib/git-run.mjs";

const ME = "removed-model-traces";
const RULES = [1, 2, 3, 4, 5, 6, 7];
/** Lines either side of a player's name in which rule 4 looks for another. */
const REACH = 3;

/** A letter, a digit or an underscore: what a whole word may not touch. */
const WORD = String.raw`[\p{L}\p{N}_]`;
/** What a file name may not touch: `a-b.png` is not `b.png`. */
const NAME = String.raw`[\p{L}\p{N}_.-]`;
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const PLACEHOLDER = /\{\d+\}/g;
/**
 * A binding hyphen, as core's reading parser defines it: directly after a
 * letter or digit and before whitespace. Restated here because this script
 * may not import core's build, and only to print a reading both ways.
 */
const BINDING_HYPHEN = /(?<=[\p{L}\p{N}])-(?=\s)/gu;

// Only the syntax characters: under the `u` flag an escaped hyphen outside
// a class is a syntax error, not a literal.
const esc = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const firstLine = (err) => String(err?.message ?? err).split("\n")[0];
const words = (s) => s.trim().split(/\s+/).filter(Boolean);

/** One pattern for many literal terms, or null when there are none. */
function anyOf(terms, { before = `(?<!${WORD})`, after = `(?!${WORD})`, flags = "gu" } = {}) {
  const list = [...new Set(terms)].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  if (list.length === 0) return null;
  return new RegExp(`${before}(${list.map(esc).join("|")})${after}`, flags);
}

/**
 * The arguments. Anything unknown is refused: `opt` ignores what it is not
 * asked for, and a misspelt --worktree would search the tree of --to and
 * print a result that looks like the one asked for.
 */
function args() {
  const valued = ["--from", "--to", "--search"];
  const argv = process.argv.slice(2);
  const stray = argv.find((a, i) =>
    ![...valued, "--worktree"].includes(a) && !valued.includes(argv[i - 1])
  );
  if (stray !== undefined) throw new Error(`unknown argument ${stray}`);
  const given = {
    from: opt("--from"),
    to: opt("--to", "HEAD"),
    search: opt("--search"),
    worktree: argv.includes("--worktree"),
  };
  if (given.from === null) {
    throw new Error("--from <commit id> is required: a commit that still has the removed files");
  }
  if (given.worktree && given.search) {
    throw new Error("--search and --worktree are alternatives; give one");
  }
  return given;
}

/** Every blob in a commit's tree: path to object id. */
function treeOf(git, id) {
  const files = new Map();
  for (const rec of git.run(["ls-tree", "-r", "-z", "--full-tree", id]).split("\0")) {
    const tab = rec.indexOf("\t");
    if (tab === -1) continue;
    const [, type, oid] = rec.slice(0, tab).split(" ");
    // A submodule is a commit, not a blob: it has no lines to read.
    if (type === "blob") files.set(rec.slice(tab + 1), oid);
  }
  // No commit of a repository worth asking about is empty, so no file at
  // all is git answering about something else; read as a tree it would
  // make every path "removed", or leave nothing to search.
  if (files.size === 0) throw new Error(`git lists no file in the tree of ${id}`);
  return files;
}

/**
 * The contents of many blobs in one git process: object id to bytes. One
 * `git show` per file is some thousands of processes for a whole tree.
 */
function blobs(root, oids) {
  const unique = [...new Set(oids)];
  const out = new Map();
  if (unique.length === 0) return out;
  let buf;
  try {
    buf = execFileSync("git", ["cat-file", "--batch"], {
      cwd: root,
      input: `${unique.join("\n")}\n`,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 2 ** 31 - 1,
    });
  } catch (err) {
    throw new Error(`\`git cat-file --batch\` failed: ${firstLine(err)}`);
  }
  let at = 0;
  for (const oid of unique) {
    const nl = buf.indexOf(10, at);
    const header = nl === -1 ? "" : buf.toString("latin1", at, nl);
    const [got, type, size] = header.split(" ");
    // A missing object is answered "<id> missing" with exit 0.
    if (got !== oid || type !== "blob") {
      throw new Error(`git could not read object ${oid} (${header || "no answer"})`);
    }
    out.set(oid, buf.subarray(nl + 1, nl + 1 + Number(size)));
    at = nl + 1 + Number(size) + 1;
  }
  return out;
}

/**
 * What the rules read of a removed model, or a throw naming the key that
 * is absent. Strict, where the reading of a model that stays is not: an
 * id or a reading this could not find is a list silently shorter, and a
 * rule that then reports nothing.
 */
function removedModel(path, doc) {
  const without = (key) => {
    throw new Error(`the removed model ${path} is without a key this reads: ${key}`);
  };
  const str = (v, key) => (typeof v === "string" && v !== "" ? v : without(key));
  const list = (v, key) => (Array.isArray(v) ? v : without(key));
  if (!isMap(doc) || !isMap(doc.model)) without("`model`, a mapping");
  const model = doc.model;
  // A list the serializer leaves out when it is empty is an empty list.
  // Present, each is read strictly.
  const optional = (v, key) => (v === undefined ? [] : list(v, key));
  const objectTypes = optional(model.object_types, "`model.object_types`, a list").map((o, i) => {
    const at = `model.object_types[${i}]`;
    if (!isMap(o)) without(`${at}, a mapping`);
    return { id: str(o.id, `${at}.id`), name: str(o.name, `${at}.name`) };
  });
  const factTypes = optional(model.fact_types, "`model.fact_types`, a list").map((f, i) => {
    const at = `model.fact_types[${i}]`;
    if (!isMap(f)) without(`${at}, a mapping`);
    return {
      id: str(f.id, `${at}.id`),
      roles: list(f.roles, `${at}.roles, a list`).map((r, j) => {
        if (!isMap(r)) without(`${at}.roles[${j}], a mapping`);
        return {
          id: str(r.id, `${at}.roles[${j}].id`),
          player: str(r.player, `${at}.roles[${j}].player`),
        };
      }),
      readings: list(f.readings, `${at}.readings, a list`).map((r, j) =>
        str(r, `${at}.readings[${j}], a template string`)
      ),
    };
  });
  const subtypes = optional(model.subtype_facts, "`model.subtype_facts`, a list").map((s, i) => {
    const at = `model.subtype_facts[${i}]`;
    if (!isMap(s)) without(`${at}, a mapping`);
    return {
      subtype: str(s.subtype, `${at}.subtype`),
      supertype: str(s.supertype, `${at}.supertype`),
    };
  });
  return { objectTypes, factTypes, subtypes };
}

/**
 * The reading templates of a model that stays; a throw when it cannot be
 * read. Lenient about everything but where templates would be: a fixture
 * that is malformed on purpose still exempts the templates it holds.
 */
function templatesOf(text) {
  const doc = parse(text, { logLevel: "error" });
  if (!isMap(doc) || !isMap(doc.model)) throw new Error("no `model` mapping");
  const factTypes = doc.model.fact_types;
  const found = new Set();
  if (factTypes === undefined) return found;
  if (!Array.isArray(factTypes)) throw new Error("`model.fact_types` is not a list");
  for (const f of factTypes) {
    for (const r of Array.isArray(f?.readings) ? f.readings : []) {
      if (typeof r === "string") found.add(r);
    }
  }
  return found;
}

/** FooBar and Foo_Bar to foo_bar; HTTPServer to http_server. */
const snake = (name) =>
  name
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1_$2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1_$2")
    .toLowerCase();

/** The text between each two neighbouring placeholders of a template. */
function between(template) {
  const marks = [...template.matchAll(PLACEHOLDER)];
  const out = [];
  for (let i = 1; i < marks.length; i++) {
    out.push(template.slice(marks[i - 1].index + marks[i - 1][0].length, marks[i].index).trim());
  }
  return out.filter(Boolean);
}

/** Words as whole words, in any case, a binding hyphen written or not. */
function phrase(text) {
  const tokens = words(text).map((w) =>
    /[\p{L}\p{N}]-$/u.test(w) ? `${esc(w.slice(0, -1))}-?` : esc(w)
  );
  return new RegExp(`(?<!${WORD})${tokens.join(String.raw`\s+`)}(?!${WORD})`, "iu");
}

/** The seven lists, from the removed paths and the models among them. */
function listsFrom({ models, removed, stays, left, stayingTemplates }) {
  const names = new Set();
  const snakes = new Set();
  const factIds = new Set();
  const hex = new Set();
  /** Rule 4: each player to the players it shares a fact type with. */
  const partners = new Map();
  /** Rule 4: a lone player to its readings, each as the words between placeholders. */
  const rings = new Map();
  /** Rule 5: the reading in lower case with single spaces, to its pattern. */
  const filled = new Map();
  const templates = new Set();

  const pair = (a, b) => {
    if (a === b) return;
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!partners.has(x)) partners.set(x, new Set());
      partners.get(x).add(y);
    }
  };
  for (const model of models) {
    const nameById = new Map(model.objectTypes.map((o) => [o.id, o.name]));
    // A player is an object type's id, in a domain file sometimes with the
    // import's alias in front. An id that names nothing is read as written.
    const nameOf = (player) => {
      const bare = player.replace(/^[^:]*:/, "");
      return nameById.get(player) ?? nameById.get(bare) ?? bare;
    };
    for (const { name } of model.objectTypes) {
      const camel = /.\p{Lu}/u.test(name);
      if (!camel && !name.includes("_")) continue;
      names.add(name);
      // Only a name with an inner capital has a snake form of its own. For
      // one joined by underscores alone (Foo_id) it is the same spelling in
      // lower case, which rule 1 does not search for, and foo_id is what
      // every model with a Foo calls that column: measured on the removal
      // this was written for, one such form was 782 of rule 1's 909 lines.
      // A form with no underscore (an acronym's) is one ordinary word.
      if (camel && snake(name).includes("_")) snakes.add(snake(name));
    }
    for (const fact of model.factTypes) {
      factIds.add(fact.id);
      for (const role of fact.roles) {
        const guid = GUID.exec(role.id);
        if (guid) hex.add(guid[0].slice(0, 8).toLowerCase());
      }
      const players = fact.roles.map((r) => nameOf(r.player));
      const distinct = [...new Set(players)];
      for (const a of distinct) for (const b of distinct) pair(a, b);
      if (distinct.length === 1 && players.length > 1) {
        const readings = fact.readings.map((t) => between(t).map(phrase)).filter((r) => r.length);
        if (readings.length) {
          rings.set(distinct[0], [...(rings.get(distinct[0]) ?? []), ...readings]);
        }
      }
      for (const template of fact.readings) {
        templates.add(template);
        const said = template.replace(PLACEHOLDER, (m) => players[Number(m.slice(1, -1))] ?? m);
        for (const form of [said, said.replace(BINDING_HYPHEN, "")]) {
          const tokens = words(form);
          if (tokens.length === 0) continue;
          filled.set(
            tokens.join(" ").toLowerCase(),
            new RegExp(tokens.map(esc).join(String.raw`\s+`), "giu"),
          );
        }
      }
    }
    for (const s of model.subtypes) pair(nameOf(s.subtype), nameOf(s.supertype));
  }

  // Rule 6. The whole template, then what a test or a spec quotes of it
  // when the players are beside the point: one end's placeholder dropped,
  // or the predicate alone. One word alone is an ordinary word.
  const quoted = [];
  const predicates = [];
  for (const template of templates) {
    if (stayingTemplates.has(template)) continue;
    quoted.push(esc(template));
    const marks = [...template.matchAll(PLACEHOLDER)];
    if (marks.length > 1) {
      const head = template.slice(0, marks.at(-1).index).trim();
      const tail = template.slice(marks[0].index + marks[0][0].length).trim();
      // The open end is bare words, so it is held to a word's edge.
      if (/[\p{L}\p{N}]/u.test(head.replace(PLACEHOLDER, ""))) {
        quoted.push(`${esc(head)}(?!${WORD})`);
      }
      if (/[\p{L}\p{N}]/u.test(tail.replace(PLACEHOLDER, ""))) {
        quoted.push(`(?<!${WORD})${esc(tail)}`);
      }
    }
    for (const text of between(template)) if (words(text).length > 1) predicates.push(text);
  }

  // Rule 7.
  const stayingNames = new Set(stays.map((p) => posix.basename(p)));
  const fileNames = removed.map((p) => posix.basename(p)).filter((b) => !stayingNames.has(b));
  // A removed directory is one with no file left in it, whoever put the
  // file there: a directory the change refills is still in the tree.
  const leftDirs = new Set();
  for (const p of left) {
    for (let d = posix.dirname(p); d !== "."; d = posix.dirname(d)) leftDirs.add(d);
  }
  const dirs = new Set();
  const rootDirs = new Set();
  for (const p of removed) {
    for (let d = posix.dirname(p); d !== "." && !leftDirs.has(d); d = posix.dirname(d)) {
      // A directory at the root has one component; the slash keeps it from
      // being an ordinary word, and what follows the slash is the rest of
      // a path, so this form is held to an edge on the left alone.
      if (d.includes("/")) dirs.add(d.split("/").slice(-2).join("/"));
      else rootDirs.add(`${d}/`);
    }
  }
  const fileEdge = { before: `(?<!${NAME})`, after: String.raw`(?![\p{L}\p{N}_-])` };

  return {
    counts: {
      1: names.size + snakes.size,
      2: factIds.size,
      3: hex.size,
      // Counted as searched: a name once, however many lists hold it.
      4: new Set([...partners.keys(), ...rings.keys()]).size,
      5: filled.size,
      6: new Set(quoted).size + new Set(predicates).size,
      7: new Set(fileNames).size + dirs.size + rootDirs.size,
    },
    names: anyOf(names),
    // An underscore may follow: foo_bar_id starts with foo_bar.
    snakes: anyOf(snakes, { after: String.raw`(?![\p{L}\p{N}])` }),
    factIds: anyOf(factIds),
    // An underscore may come first: a role id is written `Fact._<guid>`.
    hex: anyOf(hex, {
      before: String.raw`(?<![\p{L}\p{N}])`,
      after: String.raw`(?![\p{L}\p{N}])`,
      flags: "giu",
    }),
    players: anyOf([...partners.keys(), ...rings.keys()], { after: `[0-9]?(?!${WORD})` }),
    partners,
    rings,
    filled,
    quoted: quoted.length ? new RegExp(quoted.join("|"), "gu") : null,
    predicates: anyOf(predicates),
    files: anyOf(fileNames, fileEdge),
    dirs: anyOf(dirs, fileEdge),
    rootDirs: anyOf(rootDirs, { before: fileEdge.before, after: "" }),
  };
}

/** The candidate lines of one file, as [line, rule] pairs. */
function scan(path, text, lists) {
  const hits = [];
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const lineOf = (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const mark = (pattern, rule) => {
    if (pattern === null) return;
    for (const m of text.matchAll(pattern)) hits.push([lineOf(m.index), rule]);
  };

  mark(lists.names, 1);
  mark(lists.snakes, 1);
  mark(lists.factIds, 2);
  mark(lists.hex, 3);

  if (lists.players !== null) {
    /** Line number to the players named on it, each with how often. */
    const named = new Map();
    for (const m of text.matchAll(lists.players)) {
      const line = lineOf(m.index);
      if (!named.has(line)) named.set(line, new Map());
      named.get(line).set(m[1], (named.get(line).get(m[1]) ?? 0) + 1);
    }
    const reach = path.endsWith(".jsonl") ? 0 : REACH;
    for (const [line, here] of named) {
      const near = new Set();
      for (let l = line - reach; l <= line + reach; l++) {
        for (const name of named.get(l)?.keys() ?? []) near.add(name);
      }
      const lineText = () => text.slice(starts[line - 1], starts[line] ?? text.length);
      const found = [...here].some(([name, times]) =>
        [...(lists.partners.get(name) ?? [])].some((other) => near.has(other))
        || (times > 1
          && (lists.rings.get(name) ?? []).some((reading) =>
            reading.every((part) => part.test(lineText()))
          ))
      );
      if (found) hits.push([line, 4]);
    }
  }

  if (lists.filled.size > 0) {
    // Two steps, since there is a pattern per reading and a tree of files:
    // a plain search of the flattened text first, the pattern only on a hit.
    // Flattened whole, not line by line, so a reading that prose wraps over
    // a line break is found, on the line where it starts.
    const flat = text.replace(/\s+/g, " ").toLowerCase();
    for (const [needle, pattern] of lists.filled) if (flat.includes(needle)) mark(pattern, 5);
  }

  mark(lists.quoted, 6);
  mark(lists.predicates, 6);
  mark(lists.files, 7);
  mark(lists.dirs, 7);
  mark(lists.rootDirs, 7);
  return hits;
}

function main() {
  const given = args();
  const root = gitAt(process.cwd()).run(["rev-parse", "--show-toplevel"]).trim();
  if (root === "") throw new Error("git names no repository root here");
  const git = gitAt(root);
  const commit = (flag, rev) => {
    const id = git.commit(rev);
    if (id === undefined) {
      throw new Error(
        `${flag} ${rev} names no commit in this clone. If history was rewritten since the `
          + "removal, no commit holds the removed files and this can no longer answer for it.",
      );
    }
    return id;
  };
  const from = commit("--from", given.from);
  // A branch name resolves too, and moves: see --from in the header.
  if (!from.startsWith(given.from)) {
    throw new Error(
      `--from ${given.from} is not a commit id. It resolves to ${from}; give that, `
        + "since a branch or a tag can name a different commit in another clone.",
    );
  }
  const to = commit("--to", given.to);
  const search = given.worktree ? null : given.search ? commit("--search", given.search) : to;

  const atFrom = treeOf(git, from);
  const atTo = treeOf(git, to);
  const removed = [...atFrom.keys()].filter((p) => !atTo.has(p));
  if (removed.length === 0) {
    throw new Error(
      `nothing is removed between ${from} and ${to}: every path at --from is still at --to, `
        + "so there is no model to look for.",
    );
  }
  const stays = [...atFrom.keys()].filter((p) => atTo.has(p));
  const isModel = (p) => p.endsWith(".orm.yaml");

  const removedModels = removed.filter(isModel);
  const stayingModels = stays.filter(isModel);
  const modelBlobs = blobs(root, [
    ...removedModels.map((p) => atFrom.get(p)),
    ...stayingModels.flatMap((p) => [atFrom.get(p), atTo.get(p)]),
  ]);
  const models = removedModels.map((p) => {
    let doc;
    try {
      doc = parse(modelBlobs.get(atFrom.get(p)).toString("utf8"), { logLevel: "error" });
    } catch (err) {
      throw new Error(`the removed model ${p} is not valid YAML: ${firstLine(err)}`);
    }
    return removedModel(p, doc);
  });

  // A model that stays exempts a template it holds at both revisions. Read
  // once per content, since most models are the same file at both.
  const stayingTemplates = new Set();
  const unread = [];
  const read = new Map();
  const templatesAt = (oid) => {
    if (!read.has(oid)) {
      try {
        read.set(oid, templatesOf(modelBlobs.get(oid).toString("utf8")));
      } catch (err) {
        read.set(oid, firstLine(err));
      }
    }
    return read.get(oid);
  };
  for (const p of stayingModels) {
    const [before, after] = [templatesAt(atFrom.get(p)), templatesAt(atTo.get(p))];
    if (typeof before === "string" || typeof after === "string") {
      unread.push(`${p} (${typeof before === "string" ? before : after})`);
      continue;
    }
    for (const t of before) if (after.has(t)) stayingTemplates.add(t);
  }

  const lists = listsFrom({ models, removed, stays, left: [...atTo.keys()], stayingTemplates });

  // What is searched: every tracked file but the removed ones, which would
  // each match themselves when the tree searched is one that has them.
  const gone = new Set(removed);
  const texts = [];
  let binary = 0;
  let absent = 0;
  let untracked = 0;
  const take = (path, bytes) => {
    // git's own test for a binary file: a NUL in the first 8000 bytes.
    if (bytes.subarray(0, 8000).includes(0)) binary += 1;
    else texts.push([path, bytes.toString("utf8")]);
  };
  if (search === null) {
    const tracked = new Set(git.run(["ls-files", "-z"]).split("\0").filter(Boolean));
    for (const path of tracked) {
      if (gone.has(path)) continue;
      let stat;
      try {
        stat = lstatSync(join(root, path));
      } catch (err) {
        // Deleted on disk and not yet staged: there is nothing to read.
        if (err.code !== "ENOENT") throw err;
        absent += 1;
        continue;
      }
      // A link is read as git stores it, as the path it names.
      if (stat.isSymbolicLink()) take(path, Buffer.from(readlinkSync(join(root, path))));
      else if (stat.isFile()) take(path, readFileSync(join(root, path)));
    }
    // A file not yet added is not searched, and a fixture written to
    // replace a removed model starts out as one: say how many there are.
    // Through the shared listing, which names untracked files whatever
    // the working directory (check:git-listing).
    // The listing also names a deletion that is staged, which is in
    // neither set and is no file to add.
    untracked = uncommittedPaths(root)
      .filter((p) => !tracked.has(p) && existsSync(join(root, p))).length;
  } else {
    const tree = search === to ? atTo : search === from ? atFrom : treeOf(git, search);
    const paths = [...tree.keys()].filter((p) => !gone.has(p));
    const contents = blobs(root, paths.map((p) => tree.get(p)));
    for (const p of paths) take(p, contents.get(tree.get(p)));
  }
  // Nothing searched is not "no candidate".
  if (texts.length === 0) {
    throw new Error("there is no text file to search outside the removed paths");
  }

  const found = new Map(RULES.map((r) => [r, new Set()]));
  const candidates = [];
  for (const [path, text] of texts) {
    const seen = new Set();
    for (const [line, rule] of scan(path, text, lists)) {
      const key = `${line} ${rule}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.get(rule).add(`${path}:${line}`);
      candidates.push([path, line, rule]);
    }
  }
  candidates.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2]));

  const out = [
    `${ME}: --from ${from}`,
    `${ME}: --to ${to}`,
    `${ME}: ${removed.length} removed path(s), ${models.length} of them model(s)`,
    `${ME}: searched ${
      search === null ? "the tracked files as they are on disk" : `the tree of ${search}`
    }: ${texts.length} text file(s) outside the removed paths${
      binary ? `; ${binary} binary file(s) not read` : ""
    }${absent ? `; ${absent} tracked file(s) absent on disk` : ""}${
      untracked ? `; ${untracked} untracked file(s) not searched until they are added` : ""
    }`,
  ];
  if (models.length === 0) {
    out.push(`${ME}: no removed file is a model (*.orm.yaml), so rules 1 to 6 search for nothing`);
  }
  for (const u of unread) {
    out.push(`${ME}: a model that stays could not be read and gives rule 6 no templates: ${u}`);
  }
  for (const [path, line, rule] of candidates) out.push(`${path}:${line}: rule ${rule}`);
  for (const rule of RULES) {
    out.push(
      `${ME}: rule ${rule}: ${found.get(rule).size} line(s), searching for ${
        lists.counts[rule]
      } term(s)`,
    );
  }
  const lines = new Set(candidates.map(([path, line]) => `${path}:${line}`));
  const files = new Set(candidates.map(([path]) => path));
  out.push(`${ME}: ${lines.size} candidate line(s) in ${files.size} file(s)`);
  process.stdout.write(`${out.join("\n")}\n`);
  return candidates.length === 0 ? 0 : 1;
}

// Everything is inside the refusal: an uncaught throw exits 1, which is
// this script's word for "found a candidate".
let status;
try {
  status = main();
} catch (err) {
  process.stderr.write(
    `${ME}: cannot answer -- ${err.message}\n`
      + "Refusing rather than reporting that nothing was found.\n",
  );
  status = 2;
}
process.exitCode = status;
