/**
 * beads-crud update: which flags replace and which add (barwise-1055,
 * barwise-1042). `--notes` replaced an issue's notes with no warning and
 * erased its history; `--depends-on` could add an edge and nothing could
 * take one away, so a wrong edge cost the issue its id (delete and
 * recreate).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CRUD = join(dirname(fileURLToPath(import.meta.url)), "..", "beads-crud.mjs");

function issue(id, extra = {}) {
  return {
    _type: "issue",
    id,
    title: id,
    status: "open",
    priority: 2,
    issue_type: "task",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

/** A throwaway git repo holding the given issues, and a runner over it. */
function tracker(issues) {
  const dir = mkdtempSync(join(tmpdir(), "beads-update-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  mkdirSync(join(dir, ".beads"));
  const file = join(dir, ".beads", "issues.jsonl");
  writeFileSync(file, issues.map((i) => JSON.stringify(i)).join("\n") + "\n");
  const run = (...args) =>
    spawnSync(process.execPath, [CRUD, ...args], { cwd: dir, encoding: "utf8" });
  const read = (id) =>
    readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((i) =>
      i.id === id
    );
  return { dir, run, read };
}

function withTracker(issues, body) {
  const t = tracker(issues);
  try {
    body(t);
  } finally {
    rmSync(t.dir, { recursive: true, force: true });
  }
}

test("--notes replaces the notes, as the usage text says", () => {
  withTracker([issue("barwise-a1a", { notes: "first" })], (t) => {
    const r = t.run("update", "barwise-a1a", "--notes", "second");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(t.read("barwise-a1a").notes, "second");
  });
});

test("--append-notes adds a line and keeps what was there", () => {
  withTracker([issue("barwise-a1a", { notes: "first" })], (t) => {
    const r = t.run("update", "barwise-a1a", "--append-notes", "second");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(t.read("barwise-a1a").notes, "first\nsecond");
  });
});

test("--append-notes on an issue with no notes starts them", () => {
  withTracker([issue("barwise-a1a")], (t) => {
    const r = t.run("update", "barwise-a1a", "--append-notes", "only");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(t.read("barwise-a1a").notes, "only");
  });
});

test("--append-notes refuses empty text and refuses to run beside --notes", () => {
  withTracker([issue("barwise-a1a", { notes: "first" })], (t) => {
    const empty = t.run("update", "barwise-a1a", "--append-notes", "");
    assert.notEqual(empty.status, 0);
    assert.match(empty.stderr, /--append-notes needs text/);
    const both = t.run("update", "barwise-a1a", "--notes", "x", "--append-notes", "y");
    assert.notEqual(both.status, 0);
    assert.match(both.stderr, /pass one, not both/);
    assert.equal(t.read("barwise-a1a").notes, "first");
  });
});

test("--remove-depends-on takes the edge away and recounts both ends", () => {
  withTracker([issue("barwise-a1a"), issue("barwise-b2b"), issue("barwise-c3c")], (t) => {
    assert.equal(t.run("update", "barwise-a1a", "--depends-on", "barwise-b2b:blocks").status, 0);
    assert.equal(t.run("update", "barwise-a1a", "--depends-on", "barwise-c3c:blocks").status, 0);
    assert.equal(t.read("barwise-a1a").dependency_count, 2);
    assert.equal(t.read("barwise-b2b").dependent_count, 1);

    const r = t.run("update", "barwise-a1a", "--remove-depends-on", "barwise-b2b");
    assert.equal(r.status, 0, r.stderr);
    const a = t.read("barwise-a1a");
    assert.deepEqual(a.dependencies.map((d) => d.depends_on_id), ["barwise-c3c"]);
    assert.equal(a.dependency_count, 1);
    assert.equal(t.read("barwise-b2b").dependent_count, 0);
  });
});

test("--remove-depends-on of the last edge leaves no dependencies key", () => {
  withTracker([issue("barwise-a1a"), issue("barwise-b2b")], (t) => {
    assert.equal(t.run("update", "barwise-a1a", "--depends-on", "barwise-b2b").status, 0);
    const r = t.run("update", "barwise-a1a", "--remove-depends-on", "barwise-b2b");
    assert.equal(r.status, 0, r.stderr);
    assert.equal("dependencies" in t.read("barwise-a1a"), false);
  });
});

test("--remove-depends-on of an edge that is not there refuses and writes nothing", () => {
  withTracker([issue("barwise-a1a"), issue("barwise-b2b")], (t) => {
    const r = t.run("update", "barwise-a1a", "--remove-depends-on", "barwise-b2b");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /has no dependency on barwise-b2b/);
    assert.equal(t.read("barwise-a1a").updated_at, "2026-01-01T00:00:00Z");
  });
});

test("a flag given twice is refused, so a second --depends-on is not dropped", () => {
  withTracker([issue("barwise-a1a"), issue("barwise-b2b"), issue("barwise-c3c")], (t) => {
    const r = t.run(
      "update",
      "barwise-a1a",
      "--depends-on",
      "barwise-b2b",
      "--depends-on",
      "barwise-c3c",
    );
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--depends-on given twice/);
    assert.equal("dependencies" in t.read("barwise-a1a"), false);
    // A name Object.prototype carries is not a repeat (Object.hasOwn).
    const proto = t.run("update", "barwise-a1a", "--constructor", "x");
    assert.notEqual(proto.status, 0);
    assert.match(proto.stderr, /unknown flag\(s\) --constructor/);
  });
});

test("--remove-depends-on ID leaves the parent link; ID:TYPE removes only that type", () => {
  const child = issue("barwise-a1a.x9z", {
    dependencies: [
      { issue_id: "barwise-a1a.x9z", depends_on_id: "barwise-a1a", type: "parent-child" },
      { issue_id: "barwise-a1a.x9z", depends_on_id: "barwise-a1a", type: "related" },
    ],
  });
  withTracker([issue("barwise-a1a"), child], (t) => {
    const plain = t.run("update", "barwise-a1a.x9z", "--remove-depends-on", "barwise-a1a");
    assert.equal(plain.status, 0, plain.stderr);
    assert.deepEqual(t.read("barwise-a1a.x9z").dependencies.map((d) => d.type), ["parent-child"]);

    const again = t.run("update", "barwise-a1a.x9z", "--remove-depends-on", "barwise-a1a:related");
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /has no related dependency on barwise-a1a/);

    const parent = t.run(
      "update",
      "barwise-a1a.x9z",
      "--remove-depends-on",
      "barwise-a1a:parent-child",
    );
    assert.equal(parent.status, 0, parent.stderr);
    assert.equal("dependencies" in t.read("barwise-a1a.x9z"), false);
  });
});

test("a field flag with no value is refused, not written as true", () => {
  withTracker([issue("barwise-a1a", { notes: "history" })], (t) => {
    const r = t.run("update", "barwise-a1a", "--notes");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--notes needs a value/);
    assert.equal(t.read("barwise-a1a").notes, "history");
    const p = t.run("update", "barwise-a1a", "--priority");
    assert.notEqual(p.status, 0);
    assert.equal(t.read("barwise-a1a").priority, 2);
  });
});
