/**
 * removed-model-traces: the seven rules, on a throwaway repository
 * (docs/specs/retired-example-removal.spec.md, "The script").
 *
 * The first commit holds an invented bakery model, a picture, a YAML file
 * that is not a model, and a pantry model that stays. The second removes
 * the bakery and leaves one line of each kind the rules look for, beside
 * lines that look alike and must not match. Each file the second commit
 * leaves is written here as a table of lines, each with the rules expected
 * to name it, so a line's expectation sits next to its text.
 *
 * The script is run as a process: its exit code and what it prints are the
 * interface, and it exports nothing.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "removed-model-traces.mjs");

/**
 * The removed model. It carries each shape the script must read: a player
 * that is an id unlike its name, flow-style roles, GUIDs in role ids, a
 * player behind an import's alias, a ring, a ternary, a unary, a
 * hyphen-bound reading, a subtype, and one reading the pantry also uses.
 */
const BAKERY = `orm_version: "4.0"
model:
  name: Bakery
  object_types:
    - id: Baker
      name: Baker
      kind: entity
    - id: Loaf
      name: Loaf
      kind: entity
    - id: ot-oven-slot
      name: OvenSlot
      kind: entity
    - { id: Flour_grade, name: Flour_grade, kind: value }
    - { id: Weight, name: Weight, kind: value }
    - { id: Sourdough, name: Sourdough, kind: entity }
    - { id: Shop, name: Shop, kind: entity }
  fact_types:
    - id: Baker_bakes_Loaf
      name: Baker bakes Loaf
      roles:
        - id: Baker_bakes_Loaf._3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b
          player: Baker
        - id: Baker_bakes_Loaf._7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f
          player: Loaf
      readings:
        - "{0} bakes {1}"
        - "{1} is baked by {0}"
    - id: Loaf_rests_in_OvenSlot
      roles:
        - { id: Loaf_rests_in_OvenSlot.r1, player: Loaf }
        - { id: Loaf_rests_in_OvenSlot.r2, player: ot-oven-slot }
      readings:
        - "{0} rests in warm- {1}"
    - id: Baker_mentors_Baker
      roles:
        - { id: Baker_mentors_Baker.r1, player: Baker }
        - { id: Baker_mentors_Baker.r2, player: Baker }
      readings:
        - "{0} mentors {1}"
    - id: Baker_sells_Loaf_to_Shop
      roles:
        - { id: Baker_sells_Loaf_to_Shop.r1, player: Baker }
        - { id: Baker_sells_Loaf_to_Shop.r2, player: Loaf }
        - { id: Baker_sells_Loaf_to_Shop.r3, player: "till:Shop" }
      readings:
        - "{0} sells {1} to {2}"
    - id: Loaf_has_Weight
      roles:
        - { id: Loaf_has_Weight.r1, player: Loaf }
        - { id: Loaf_has_Weight.r2, player: Weight }
      readings:
        - "{0} has {1}"
    - id: Baker_is_certified
      roles:
        - { id: Baker_is_certified.r1, player: Baker }
      readings:
        - "{0} is certified"
  subtype_facts:
    - id: Sourdough_is_a_Loaf
      subtype: Sourdough
      supertype: Loaf
`;

/** Rows four blank lines apart, so no row is within rule 4's reach of the next. */
const apart = (...groups) =>
  groups.flatMap((g, i) => [
    ...(i ? [[""], [""], [""], [""]] : []),
    ...(Array.isArray(g[0]) ? g : [g]),
  ]);
const textOf = (table) => `${table.map(([line]) => line).join("\n")}\n`;
const expectedOf = (path, table) =>
  table.flatMap(([, ...rules], i) => rules.map((r) => `${path}:${i + 1}: rule ${r}`));
const at = (path, table, line) => {
  const i = table.findIndex(([text]) => text === line);
  assert.notEqual(i, -1, `no such row: ${line}`);
  return `${path}:${i + 1}`;
};

const NOTES = "docs/notes.md";
const NOTES_ROWS = apart(
  // Rule 1: a compound name, and the snake form of one with an inner capital.
  ["The OvenSlot is preheated.", 1],
  ["A column named oven_slot holds it.", 1],
  ["Its key is oven_slot_id here.", 1],
  ["Flour_grade is a value type.", 1],
  ["An OvenSlotter is something else."],
  ["The cold_oven_slot is not it."],
  ["The plural oven_slots is not it."],
  ["In lower case flour_grade is not searched for."],
  // Rule 2.
  ["See Baker_bakes_Loaf for the id.", 2],
  ["Its role Baker_mentors_Baker.r1 is quoted.", 2],
  ["Baker_bakes_Loaf_twice is another id."],
  // Rule 3.
  ["Role 3f2a9c1e was renamed.", 3],
  ["A title quotes _7C8D9E0F in capitals.", 3],
  ["The hash 3f2a9c1e55aa is longer."],
  // Rule 4.
  ["Each Baker makes more than one Loaf.", 4],
  [["The Baker starts early.", 4], [""], [""], ["Every Loaf is scored.", 4]],
  [["The Baker went home."], [""], [""], [""], ["A Loaf was left."]],
  ["Baker1 hands a tray to Loaf2.", 4],
  ["Baker12 is not a numbered role of Loaf."],
  ["A Baker sells to a Shop.", 4],
  ["Loaf goes in the OvenSlot.", 1, 4],
  ["A Sourdough is a kind of Loaf.", 4],
  ["Baker1 mentors Baker2.", 4],
  ["Baker1 and Baker2 both work nights."],
  ["One Baker mentors another."],
  ["A Baker checks the Weight."],
  ["Sourdough takes days."],
  // Rule 5.
  ["We wrote that baker BAKES   loaf today.", 5],
  ["LOAF RESTS IN WARM- OVENSLOT, as written.", 5],
  ["and loaf rests in warm ovenslot, as read.", 5],
  [["It says that loaf is baked", 5], ["by baker every morning."]],
  ["A baker bakes a loaf."],
  // Rule 6.
  ['A test quotes "{0} rests in warm- {1}" whole.', 6],
  ["The words rests in warm- say enough.", 6],
  ['A ring is "{0} mentors {1}".', 6],
  // One word between the placeholders, so only the cut template can match:
  // a row with two would be found by its words whichever end was cut.
  ['Or "mentors {1}" with the first left off.', 6],
  ['Or "{0} mentors" with the last left off.', 6],
  ['But "tormentors {1}" is another word.'],
  ['And "{0} mentorship" is another.'],
  ["The word mentors alone is ordinary."],
  // One placeholder: nothing to cut, and no words between two.
  ['A unary is "{0} is certified".', 6],
  ['"{0} has {1}" is everywhere.'],
  ['So is "has {1}" of it.'],
  ['The new model took "{0} sells {1} to {2}".', 6],
  ['The pantry now has "{1} is baked by {0}".', 6],
  ["Nobody writes forests in warm- weather."],
  // Rule 7.
  ["See oven-floor.png for the layout.", 7],
  ["It lived under docs/pictures before.", 7],
  ["The model was in examples/bakery too.", 7],
  ["bakery.split.yaml configured the split.", 7],
  ["and bakery.orm.yaml was the model.", 7],
  ["README.md is in many places."],
  ["cold-oven-floor.png is another picture."],
  ["The word pictures alone is ordinary."],
  // docs/ still has files in it: only a directory left empty is removed.
  ["The rest of docs/ stays where it is."],
);

/** A record is a line: the two single-player records are neighbours and must not pair. */
const LOG = "logs/run.jsonl";
const LOG_ROWS = [
  ['{"text":"Baker and Loaf in one record"}', 4],
  ['{"text":"only a Baker in this record"}'],
  ['{"text":"only a Loaf in this record"}'],
];

/** The model that stays. The second commit gives it a reading the bakery had. */
const PANTRY = "examples/pantry/pantry.orm.yaml";
const pantryRows = (changed) => [
  ['orm_version: "1.1"'],
  ["model:"],
  ["  name: Pantry"],
  ["  object_types:"],
  ["    - { id: jar, name: Jar, kind: entity }"],
  ["    - { id: label, name: Label, kind: value }"],
  ["  fact_types:"],
  ["    - id: jar-has-label"],
  ["      roles:"],
  ["        - { id: jar-has-label-1, player: jar }"],
  ["        - { id: jar-has-label-2, player: label }"],
  ["      readings:"],
  ['        - "{0} has {1}"'],
  ...(changed ? [['        - "{1} is baked by {0}"', 6]] : []),
];

/** A model the change adds, with a reading the bakery had. */
const STALL = "examples/stall/stall.orm.yaml";
const STALL_ROWS = [
  ['orm_version: "4.0"'],
  ["model:"],
  ["  name: Stall"],
  ["  object_types:"],
  ["    - { id: Stall, name: Stall, kind: entity }"],
  ["    - { id: Crate, name: Crate, kind: entity }"],
  ["    - { id: Cart, name: Cart, kind: entity }"],
  ["  fact_types:"],
  ["    - id: Stall_sells_Crate_to_Cart"],
  ["      roles:"],
  ["        - { id: r1, player: Stall }"],
  ["        - { id: r2, player: Crate }"],
  ["        - { id: r3, player: Cart }"],
  ["      readings:"],
  ['        - "{0} sells {1} to {2}"', 6],
];

/** A model that stays and is not YAML. Its text holds a bakery reading all the same. */
const BROKEN = "examples/pantry/broken.orm.yaml";
const BROKEN_ROWS = [
  ["model:"],
  ["  fact_types:"],
  ['    - readings: ["{0} mentors {1}"', 6],
  ["  : ["],
];

const EXPECTED = [
  ...expectedOf(NOTES, NOTES_ROWS),
  ...expectedOf(BROKEN, BROKEN_ROWS),
  ...expectedOf(PANTRY, pantryRows(true)),
  ...expectedOf(STALL, STALL_ROWS),
  ...expectedOf(LOG, LOG_ROWS),
].sort((a, b) => {
  const [, pa, la, ra] = /^(.*):(\d+): rule (\d)$/.exec(a);
  const [, pb, lb, rb] = /^(.*):(\d+): rule (\d)$/.exec(b);
  return pa < pb ? -1 : pa > pb ? 1 : la - lb || ra - rb;
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const REMOVED = [
  "examples/bakery/bakery.orm.yaml",
  "examples/bakery/bakery.split.yaml",
  "examples/bakery/README.md",
  "docs/pictures/oven-floor.png",
];

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/**
 * Two commits: the bakery, then the tree without it. `traces: false` leaves
 * nothing behind that the rules could find; `model` stands in a model that
 * cannot be read.
 */
function bakeryRepo({ model = BAKERY, traces = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "barwise-removed-traces-"));
  made.push(dir);
  const g = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const put = (path, content) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const commit = (message) => {
    g("add", "-A");
    g("commit", "-q", "-m", message);
    return g("rev-parse", "HEAD");
  };
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@t");
  g("config", "user.name", "t");
  g("config", "commit.gpgsign", "false");

  put("examples/bakery/bakery.orm.yaml", model);
  // Not a model by its name. Read as one it would be a refusal.
  put("examples/bakery/bakery.split.yaml", "model: not-a-model\ncontexts:\n  - front\n  - back\n");
  put("examples/bakery/README.md", "# The example\n");
  put("docs/pictures/oven-floor.png", PNG);
  put("docs/README.md", "# Notes on the pantry\n");
  put("docs/base.md", "The OvenSlot was described here.\n");
  // Bytes git calls binary, with words the rules would find in text.
  put("docs/crumb.png", Buffer.concat([PNG, Buffer.from("OvenSlot Baker Loaf\n")]));
  put(PANTRY, textOf(pantryRows(false)));
  if (traces) put(BROKEN, textOf(BROKEN_ROWS));
  const from = commit("with the bakery");

  for (const path of REMOVED) rmSync(join(dir, path));
  put("docs/base.md", "Reworded since.\n");
  if (traces) {
    put(NOTES, textOf(NOTES_ROWS));
    put(LOG, textOf(LOG_ROWS));
    put(PANTRY, textOf(pantryRows(true)));
    put(STALL, textOf(STALL_ROWS));
  }
  const to = commit("without it");
  const run = (args, cwd = dir) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
  return { dir, from, to, put, g, run };
}

const candidates = (stdout) =>
  stdout.split("\n").filter((l) => /^(?!removed-model-traces:).*:\d+: rule \d$/.test(l));
const ofRule = (list, rule) => list.filter((l) => l.endsWith(`: rule ${rule}`));

// Built on first use, inside a test: at module scope a failure here would
// drop every test below it from the count without a word.
let sharedRun;
function shared() {
  if (!sharedRun) {
    const repo = bakeryRepo();
    const out = repo.run(["--from", repo.from]);
    sharedRun = { repo, out, found: candidates(out.stdout) };
  }
  return sharedRun;
}

test("the two revisions come first, as full commit ids, with the number of removed paths", () => {
  const { repo, out } = shared();
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(out.stdout.split("\n").slice(0, 3), [
    `removed-model-traces: --from ${repo.from}`,
    `removed-model-traces: --to ${repo.to}`,
    "removed-model-traces: 4 removed path(s), 1 of them model(s)",
  ]);
  // A short id or a name is printed in full, so a record says which commit.
  const short = repo.run(["--from", repo.from.slice(0, 10), "--to", "main"]);
  assert.equal(short.stdout, out.stdout);
});

for (
  const [rule, what] of [
    [1, "a compound name, and the snake form of one with an inner capital"],
    [2, "a fact type id"],
    [3, "the first eight characters of a role GUID, in either case"],
    [4, "two players of one fact type, on a line or within three"],
    [5, "a reading with its players filled in, in any case and across a line break"],
    [6, "a template no staying model uses, whole, cut at one end, or its words"],
    [7, "a removed file's base name, and a removed directory's last two components"],
  ]
) {
  test(`rule ${rule} finds ${what}, and only that`, () => {
    const { found } = shared();
    const expected = ofRule(EXPECTED, rule);
    assert.ok(expected.length > 0, "the fixture expects nothing of this rule");
    assert.deepEqual(ofRule(found, rule), expected);
  });
}

test("every candidate is printed once, in order, and counted by rule", () => {
  const { out, found } = shared();
  assert.deepEqual(found, EXPECTED);
  for (const rule of [1, 2, 3, 4, 5, 6, 7]) {
    assert.match(
      out.stdout,
      new RegExp(
        `^removed-model-traces: rule ${rule}: ${
          ofRule(EXPECTED, rule).length
        } line\\(s\\), searching for [1-9]\\d* term\\(s\\)$`,
        "m",
      ),
    );
  }
  const lines = new Set(EXPECTED.map((c) => c.replace(/: rule \d$/, "")));
  assert.match(out.stdout, new RegExp(`${lines.size} candidate line\\(s\\) in 5 file\\(s\\)\n$`));
});

test("rule 4 reads a player behind an alias, one that is an id, a subtype pair and a numbered role", () => {
  const { found } = shared();
  const rule4 = (line) => found.includes(`${at(NOTES, NOTES_ROWS, line)}: rule 4`);
  // `till:Shop` is Shop, and any two players of the ternary are enough.
  assert.ok(rule4("A Baker sells to a Shop."));
  // `ot-oven-slot` is the id of OvenSlot.
  assert.ok(rule4("Loaf goes in the OvenSlot."));
  assert.ok(rule4("A Sourdough is a kind of Loaf."));
  assert.ok(rule4("Baker1 hands a tray to Loaf2."));
  // Three lines apart is in reach; four is not; nor are players of two facts.
  assert.ok(rule4("The Baker starts early.") && rule4("Every Loaf is scored."));
  assert.ok(!rule4("The Baker went home.") && !rule4("A Loaf was left."));
  assert.ok(!rule4("A Baker checks the Weight."));
});

test("rule 4, one player: the name twice with the reading's words, and neither alone", () => {
  const { found } = shared();
  const rule4 = (line) => found.includes(`${at(NOTES, NOTES_ROWS, line)}: rule 4`);
  assert.ok(rule4("Baker1 mentors Baker2."));
  assert.ok(!rule4("Baker1 and Baker2 both work nights."));
  assert.ok(!rule4("One Baker mentors another."));
});

test("rule 4 in a .jsonl file looks no further than the record", () => {
  const { found } = shared();
  assert.deepEqual(found.filter((c) => c.startsWith(`${LOG}:`)), [`${LOG}:1: rule 4`]);
});

test("rule 6: a model the change adds exempts nothing, nor one that gains the template", () => {
  const { found } = shared();
  const rule6 = (line) => found.includes(`${at(NOTES, NOTES_ROWS, line)}: rule 6`);
  // stall.orm.yaml is new at --to and holds this template.
  assert.ok(rule6('The new model took "{0} sells {1} to {2}".'));
  // pantry.orm.yaml stays, and holds this one at --to only.
  assert.ok(rule6('The pantry now has "{1} is baked by {0}".'));
  // It held this one at both.
  assert.ok(!rule6('"{0} has {1}" is everywhere.'));
  assert.ok(!rule6('So is "has {1}" of it.'));
});

test("a removed YAML file that is not a model gives its name and is not read as one", () => {
  const { out, found } = shared();
  assert.equal(out.status, 1);
  assert.equal(out.stderr, "");
  assert.ok(
    found.includes(`${at(NOTES, NOTES_ROWS, "bakery.split.yaml configured the split.")}: rule 7`),
  );
});

test("a model that stays and cannot be read is named, exempts nothing, and is not a refusal", () => {
  const { out, found } = shared();
  assert.equal(out.status, 1);
  assert.match(
    out.stdout,
    /^removed-model-traces: a model that stays could not be read and gives rule 6 no templates: examples\/pantry\/broken\.orm\.yaml \(.+\)$/m,
  );
  // Its text holds the template, which is searched for all the same.
  assert.ok(found.includes(`${at(NOTES, NOTES_ROWS, 'A ring is "{0} mentors {1}".')}: rule 6`));
  assert.ok(found.includes(`${BROKEN}:3: rule 6`));
});

test("a binary file is not read, and the output says how many were not", () => {
  const { out, found } = shared();
  assert.match(
    out.stdout,
    /searched the tree of [0-9a-f]{40}: \d+ text file\(s\) outside the removed paths; 1 binary file\(s\) not read$/m,
  );
  assert.deepEqual(found.filter((c) => c.startsWith("docs/crumb.png")), []);
});

test("the same revisions give the same output, from the root and from a directory below it", () => {
  const { repo, out } = shared();
  assert.equal(repo.run(["--from", repo.from]).stdout, out.stdout);
  const below = repo.run(["--from", repo.from], join(repo.dir, "docs"));
  assert.equal(below.status, 1, below.stderr);
  assert.equal(below.stdout, out.stdout);
});

test("no candidate is exit 0, with each rule's count and what it searched for", () => {
  const repo = bakeryRepo({ traces: false });
  const out = repo.run(["--from", repo.from]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(candidates(out.stdout), []);
  assert.match(
    out.stdout,
    /^removed-model-traces: rule 1: 0 line\(s\), searching for 3 term\(s\)$/m,
  );
  assert.match(
    out.stdout,
    /^removed-model-traces: rule 7: 0 line\(s\), searching for 5 term\(s\)$/m,
  );
  assert.match(out.stdout, /0 candidate line\(s\) in 0 file\(s\)\n$/);
});

test("--search reads another tree, outside the removed paths", () => {
  const repo = bakeryRepo({ traces: false });
  const out = repo.run(["--from", repo.from, "--search", repo.from]);
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stdout, new RegExp(`searched the tree of ${repo.from}:`));
  // The line the second commit reworded; the model's own lines are not candidates.
  assert.deepEqual(candidates(out.stdout), ["docs/base.md:1: rule 1"]);
});

test("--worktree reads the tracked files as they are on disk", () => {
  const repo = bakeryRepo({ traces: false });
  repo.put("docs/base.md", "Reworded since.\nThe OvenSlot is back.\n");
  repo.put("docs/untracked.md", "An OvenSlot nobody added.\n");
  rmSync(join(repo.dir, "docs/README.md"));
  // A removed path put back and staged is tracked again, and is still one
  // of the removed paths: its own lines are not candidates.
  repo.put(REMOVED[0], BAKERY);
  repo.g("add", REMOVED[0]);
  const committed = repo.run(["--from", repo.from]);
  assert.equal(committed.status, 0, committed.stderr);
  const disk = repo.run(["--from", repo.from, "--worktree"]);
  assert.equal(disk.status, 1, disk.stderr);
  assert.deepEqual(candidates(disk.stdout), ["docs/base.md:2: rule 1"]);
  assert.match(
    disk.stdout,
    /searched the tracked files as they are on disk: .*; 1 tracked file\(s\) absent on disk; 1 untracked file\(s\) not searched until they are added$/m,
  );
  // `git ls-files` answers relative to where it is run.
  assert.equal(
    repo.run(["--from", repo.from, "--worktree"], join(repo.dir, "docs")).stdout,
    disk.stdout,
  );
});

test("--worktree does not count a staged deletion as a file to add", () => {
  const repo = bakeryRepo({ traces: false });
  repo.g("rm", "-q", "docs/README.md");
  const disk = repo.run(["--from", repo.from, "--worktree"]);
  assert.equal(disk.status, 0, disk.stderr);
  // The line names untracked files only when there are some.
  assert.match(
    disk.stdout,
    /^removed-model-traces: searched the tracked files as they are on disk/m,
  );
  assert.doesNotMatch(disk.stdout, /untracked file\(s\)/);
});

test("rule 7 finds a path under a removed directory that sat at the root", () => {
  const repo = bakeryRepo({ traces: false });
  repo.put("attic/plan.md", "# A plan\n");
  repo.g("add", "-A");
  repo.g("commit", "-q", "-m", "an attic");
  const from = repo.g("rev-parse", "HEAD");
  rmSync(join(repo.dir, "attic"), { recursive: true });
  // The slash is followed by the rest of a path, which is the common
  // case; a longer word that ends the same way is not the directory.
  repo.put("docs/ref.md", "See attic/sketch.png for it.\nNot the mattic/sketch.png one.\n");
  repo.g("add", "-A");
  repo.g("commit", "-q", "-m", "without it");
  const out = repo.run(["--from", from]);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(candidates(out.stdout), ["docs/ref.md:1: rule 7"]);
});

/** A refusal: exit 2, the reason on stderr, and no result at all on stdout. */
function refuses(out, reason) {
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.match(out.stderr, /^removed-model-traces: cannot answer -- /);
  assert.match(out.stderr, reason);
  assert.equal(out.stdout, "");
}

test("refuses a revision that names no commit, and says which flag", () => {
  const repo = bakeryRepo({ traces: false });
  const none = "0123456789abcdef0123456789abcdef01234567";
  refuses(
    repo.run(["--from", none]),
    /--from 0123456789abcdef0123456789abcdef01234567 names no commit/,
  );
  refuses(
    repo.run(["--from", repo.from, "--to", "no-such-branch"]),
    /--to no-such-branch names no commit/,
  );
  refuses(
    repo.run(["--from", repo.from, "--search", "no-such-branch"]),
    /--search no-such-branch names no commit/,
  );
});

test("refuses when nothing is removed between the two revisions", () => {
  const repo = bakeryRepo({ traces: false });
  refuses(repo.run(["--from", repo.to]), /nothing is removed between/);
  // The wrong way round: the later commit adds nothing the earlier lacks here.
  refuses(repo.run(["--from", repo.to, "--to", repo.from]), /nothing is removed between/);
});

test("refuses a removed model that is not valid YAML", () => {
  const repo = bakeryRepo({ model: "model:\n  object_types: [unclosed\n", traces: false });
  refuses(
    repo.run(["--from", repo.from]),
    /the removed model examples\/bakery\/bakery\.orm\.yaml is not valid YAML/,
  );
});

test("refuses a removed model without a key the rules read, and names the key", () => {
  const cases = [
    ["name: no model here\n", /without a key this reads: `model`, a mapping/],
    [
      BAKERY.replace(/ {2}fact_types:[\s\S]*$/, "  fact_types: none\n"),
      /`model\.fact_types`, a list/,
    ],
    [
      BAKERY.replace('      readings:\n        - "{0} mentors {1}"\n', ""),
      /model\.fact_types\[2\]\.readings, a list/,
    ],
    [BAKERY.replace(", player: Weight }", " }"), /model\.fact_types\[4\]\.roles\[1\]\.player/],
    [
      BAKERY.replace("    - id: Loaf\n      name: Loaf\n", "    - id: Loaf\n"),
      /model\.object_types\[1\]\.name/,
    ],
    [BAKERY.replace("      supertype: Loaf\n", ""), /model\.subtype_facts\[0\]\.supertype/],
  ];
  for (const [model, reason] of cases) {
    assert.notEqual(model, BAKERY, `the case for ${reason} changed nothing`);
    const repo = bakeryRepo({ model, traces: false });
    refuses(repo.run(["--from", repo.from]), reason);
  }
});

test("a removed model with no fact types is answered, since the serializer leaves an empty list out", () => {
  // Refused, one such model stopped the report for every other removed file.
  const repo = bakeryRepo({ model: BAKERY.replace(/ {2}fact_types:[\s\S]*$/, ""), traces: false });
  repo.put("docs/base.md", "Reworded since.\nThe OvenSlot is back.\n");
  repo.g("commit", "-q", "-am", "a trace");
  const out = repo.run(["--from", repo.from]);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(candidates(out.stdout), ["docs/base.md:2: rule 1"]);
});

test("the binding hyphen is the one core's reading parser defines", () => {
  // The script restates the pattern because it may not import core's build
  // (must-agree-copies): this fails when either side changes alone.
  const core = readFileSync(
    join(dirname(SCRIPT), "..", "packages", "core", "src", "model", "ReadingOrder.ts"),
    "utf8",
  );
  const wordEnd = core.match(/^const WORD_END = String\.raw`(.+)`;$/m);
  const template = core.match(
    /^const BINDING_HYPHEN = new RegExp\(String\.raw`(.+)`, "(\w+)"\);$/m,
  );
  assert.ok(
    wordEnd && template,
    "core's WORD_END or BINDING_HYPHEN is no longer written as this reads it",
  );
  const mine = readFileSync(SCRIPT, "utf8").match(/^const BINDING_HYPHEN = \/(.+)\/(\w+);$/m);
  assert.ok(mine, "the script's BINDING_HYPHEN is no longer written as this reads it");
  assert.equal(mine[1], template[1].replace("${WORD_END}", wordEnd[1]));
  assert.equal(mine[2], template[2]);
});

test("refuses arguments it cannot act on", () => {
  const repo = bakeryRepo({ traces: false });
  refuses(repo.run([]), /--from <commit id> is required/);
  // A branch resolves to a commit, and to another one in another clone.
  refuses(repo.run(["--from", "main~1"]), /--from main~1 is not a commit id/);
  repo.g("branch", "beef", repo.from);
  refuses(repo.run(["--from", "beef"]), /--from beef is not a commit id/);
  refuses(repo.run(["--from"]), /--from needs a value/);
  refuses(repo.run(["--from", repo.from, "--search", repo.from, "--worktree"]), /alternatives/);
  // A misspelt flag must not fall back to searching another tree.
  refuses(repo.run(["--from", repo.from, "--work-tree"]), /unknown argument --work-tree/);
});

test("refuses outside a git repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-removed-traces-bare-"));
  made.push(dir);
  // GIT_CEILING_DIRECTORIES keeps git from finding a repository above the
  // temp directory, where one machine may have one and another not.
  const out = spawnSync(process.execPath, [SCRIPT, "--from", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir) },
  });
  refuses(out, /git rev-parse --show-toplevel/);
});
