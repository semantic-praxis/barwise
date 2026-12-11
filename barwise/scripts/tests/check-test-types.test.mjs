/**
 * check-test-types (docs/specs/test-type-ratchet.spec.md, WS1): tsc's output
 * shapes, the comparison, and the gate end to end in a throwaway repository
 * with one package.
 *
 * The end-to-end cases run the real tsc (symlinked from this checkout) over a
 * test file with a planted `const n: number = "x"`, so the row the gate
 * records is one tsc actually reported, not one this file made up. The
 * refusal cases swap in a fake tsc, because the readings they need -- a
 * signal, a stray line, a non-zero exit with nothing printed -- are ones the
 * real compiler does not give on demand.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  compareRows,
  configsThatDiffer,
  packagesWithTests,
  parseTsc,
  START_NOTE,
  toRows,
} from "../check-test-types.mjs";
import { gate, REPO, stage, tempRepo } from "./gates-helpers.mjs";

const BW = "/r/barwise";
const PKG = "/r/barwise/packages/learn";

test("parseTsc reads a diagnostic and folds its indented lines into it", () => {
  const out = [
    "tests/a.test.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "  Type 'string' is not assignable to type 'number'.",
    "    deeper elaboration",
    "",
  ].join("\n");
  const { diagnostics, refusals } = parseTsc(out, PKG, BW);
  assert.deepEqual(refusals, []);
  assert.deepEqual(diagnostics, [
    {
      file: "packages/learn/tests/a.test.ts",
      line: 3,
      code: 2322,
      message: "Type 'string' is not assignable to type 'number'.",
    },
  ]);
});

test("parseTsc normalises paths tsc printed relative to the package directory", () => {
  const out = [
    "../core/tests/helpers/ModelBuilder.ts(356,9): error TS2322: x",
    "../../vitest.shared.ts(118,38): error TS1470: y",
  ].join("\n");
  const files = parseTsc(out, PKG, BW).diagnostics.map((d) => d.file);
  assert.deepEqual(files, ["packages/core/tests/helpers/ModelBuilder.ts", "vitest.shared.ts"]);
});

test("parseTsc refuses a global error, a stray line, and a continuation with nothing above it", () => {
  const { diagnostics, refusals } = parseTsc(
    ["  orphan", "error TS5083: Cannot read file 'x/tsconfig.json'.", "Found 3 errors."].join("\n"),
    PKG,
    BW,
  );
  assert.deepEqual(diagnostics, []);
  assert.equal(refusals.length, 3);
  assert.match(refusals[0], /continuation with no diagnostic/);
  assert.match(refusals[1], /error with no file: TS5083/);
  assert.match(refusals[2], /unrecognised line: Found 3 errors/);
});

test("compareRows: new and higher raise, gone and lower lower, equal is quiet, a bad note or count is unreadable", () => {
  const d = (file, code, n) =>
    Array.from({ length: n }, (_, i) => ({ file, line: i + 1, code, message: "m" }));
  const run = toRows("p", [
    ...d("f.ts", 2322, 2), // equal
    ...d("g.ts", 2339, 3), // higher
    ...d("h.ts", 2345, 1), // new
    ...d("k.ts", 2304, 1), // lower
  ]);
  const baseline = {
    "p::f.ts::TS2322": { count: 2, note: "n" },
    "p::g.ts::TS2339": { count: 2, note: "n" },
    "p::k.ts::TS2304": { count: 2, note: "n" }, // one below: the boundary
    "p::gone.ts::TS2322": { count: 1, note: "" },
    "p::typo.ts::TS2322": { Count: 3, note: "raised by hand" },
  };
  assert.deepEqual(compareRows(baseline, run), {
    raised: ["p::g.ts::TS2339", "p::h.ts::TS2345"],
    lowered: ["p::gone.ts::TS2322", "p::k.ts::TS2304", "p::typo.ts::TS2322"],
    unreadable: [
      "p::gone.ts::TS2322: no note",
      "p::typo.ts::TS2322: count is not a positive whole number",
    ],
  });
});

test("configsThatDiffer names a package whose tests config is not the others'", () => {
  const same = '{ "extends": "./tsconfig.json", "exclude": ["dist", "tests/types/**"] }';
  const respaced = '{"extends":"./tsconfig.json","exclude":["dist","tests/types/**"]}';
  const drifted = '{ "extends": "./tsconfig.json", "exclude": ["dist"] }';
  assert.deepEqual(configsThatDiffer({ core: same, llm: respaced, mcp: drifted }), ["mcp"]);
  assert.deepEqual(configsThatDiffer({ core: same, llm: respaced }), []);
});

test("packagesWithTests finds packages with tracked tests and leaves vscode out", () => {
  assert.deepEqual(
    packagesWithTests([
      "barwise/packages/core/tests/a.test.ts",
      "barwise/packages/core/src/a.ts",
      "barwise/packages/vscode/tests/b.test.ts",
      "barwise/packages/llm/src/c.ts",
      "barwise/packages/mcp/tests/d.test.ts",
    ]),
    ["core", "mcp"],
  );
});

// --- end to end ------------------------------------------------------

const TSC_REAL = join(REPO, "barwise", "node_modules", "typescript");
const PLANTED = 'export const n: number = "x";\n';
const CLEAN = "export const n: number = 1;\n";

/** One package, `demo`, committed, with a built dist and the given test body. */
function demoRepo(testBody) {
  const dir = tempRepo();
  const p = "barwise/packages/demo";
  stage(dir, `${p}/package.json`, '{ "name": "demo", "private": true }\n');
  stage(
    dir,
    `${p}/tsconfig.json`,
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        types: [],
      },
      include: ["src/**/*.ts"],
    }) + "\n",
  );
  stage(
    dir,
    `${p}/tsconfig.tests.json`,
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { noEmit: true },
      include: ["src/**/*.ts", "tests/**/*.ts"],
    }) + "\n",
  );
  stage(dir, `${p}/src/index.ts`, "export const one = 1;\n");
  stage(dir, `${p}/tests/a.test.ts`, testBody);
  execFileSync("git", ["commit", "-qm", "demo"], { cwd: dir });
  // Written after src, so --write's stale-dist check sees a fresh build.
  mkdirSync(join(dir, p, "dist"), { recursive: true });
  writeFileSync(join(dir, p, "dist", "index.js"), "export const one = 1;\n");
  return dir;
}

function realTsc(dir) {
  mkdirSync(join(dir, "barwise", "node_modules"), { recursive: true });
  symlinkSync(TSC_REAL, join(dir, "barwise", "node_modules", "typescript"));
}

function fakeTsc(dir, body) {
  const bin = join(dir, "barwise", "node_modules", "typescript", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "tsc"), body);
}

function commit(dir, name, contents) {
  stage(dir, name, contents);
  execFileSync("git", ["commit", "-qm", name], { cwd: dir });
}

const baselineOf = (dir) =>
  JSON.parse(readFileSync(join(dir, "barwise", "test-types-baseline.json"), "utf8")).errors;

test("a planted type error is recorded by the first write, and the check then passes", () => {
  const dir = demoRepo(PLANTED);
  try {
    realTsc(dir);
    const none = gate("check-test-types.mjs", dir);
    assert.equal(none.status, 2, none.stdout + none.stderr);
    assert.match(none.stderr, /first `--write` records one/);

    const w = gate("check-test-types.mjs", dir, "--write");
    assert.equal(w.status, 0, w.stdout + w.stderr);
    assert.deepEqual(baselineOf(dir), {
      "demo::packages/demo/tests/a.test.ts::TS2322": {
        package: "demo",
        file: "packages/demo/tests/a.test.ts",
        code: "TS2322",
        count: 1,
        note: START_NOTE,
      },
    });

    const c = gate("check-test-types.mjs", dir);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(c.stdout, /1 error\(s\) in 1 row\(s\) across 1 package\(s\) match the baseline/);

    // A row with no note is a raise nobody explained: the check refuses it.
    const path = join(dir, "barwise", "test-types-baseline.json");
    const file = JSON.parse(readFileSync(path, "utf8"));
    file.errors["demo::packages/demo/tests/a.test.ts::TS2322"].note = " ";
    writeFileSync(path, JSON.stringify(file));
    const unnoted = gate("check-test-types.mjs", dir);
    assert.equal(unnoted.status, 2, unnoted.stdout + unnoted.stderr);
    assert.match(unnoted.stderr, /no note/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a fixed error fails the check as stale until --write lowers it; a new one fails and --write refuses it", () => {
  const dir = demoRepo(PLANTED);
  try {
    realTsc(dir);
    assert.equal(gate("check-test-types.mjs", dir, "--write").status, 0);

    commit(dir, "barwise/packages/demo/tests/a.test.ts", CLEAN);
    const stale = gate("check-test-types.mjs", dir);
    assert.equal(stale.status, 1, stale.stdout + stale.stderr);
    assert.match(
      stale.stderr,
      /STALE demo::packages\/demo\/tests\/a\.test\.ts::TS2322: baseline records 1, the run has 0/,
    );
    assert.match(stale.stderr, /--write/);

    const lower = gate("check-test-types.mjs", dir, "--write");
    assert.equal(lower.status, 0, lower.stdout + lower.stderr);
    assert.deepEqual(baselineOf(dir), {});
    assert.equal(gate("check-test-types.mjs", dir).status, 0);

    commit(dir, "barwise/packages/demo/tests/a.test.ts", PLANTED);
    const raised = gate("check-test-types.mjs", dir);
    assert.equal(raised.status, 1, raised.stdout + raised.stderr);
    assert.match(
      raised.stderr,
      /NEW demo::packages\/demo\/tests\/a\.test\.ts::TS2322: 1 error\(s\), baseline allows 0/,
    );
    assert.match(
      raised.stderr,
      /a\.test\.ts:1 TS2322 Type 'string' is not assignable to type 'number'/,
    );

    const refused = gate("check-test-types.mjs", dir, "--write");
    assert.equal(refused.status, 2, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /--write only lowers/);
    assert.deepEqual(baselineOf(dir), {}, "a refused write writes nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--write refuses an untracked test file and a dist older than src", () => {
  const dir = demoRepo(PLANTED);
  try {
    realTsc(dir);
    writeFileSync(join(dir, "barwise/packages/demo/tests/scratch.test.ts"), PLANTED);
    const untracked = gate("check-test-types.mjs", dir, "--write");
    assert.equal(untracked.status, 2, untracked.stdout + untracked.stderr);
    assert.match(untracked.stderr, /scratch\.test\.ts/);
    assert.equal(existsSync(join(dir, "barwise", "test-types-baseline.json")), false);
    rmSync(join(dir, "barwise/packages/demo/tests/scratch.test.ts"));

    // A source edit after the build: the dist is now older than src.
    writeFileSync(join(dir, "barwise/packages/demo/src/index.ts"), "export const one = 2;\n");
    const stale = gate("check-test-types.mjs", dir, "--write");
    assert.equal(stale.status, 2, stale.stdout + stale.stderr);
    assert.match(stale.stderr, /dist is older than src in demo/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the gate refuses rather than reads: a signal, a stray line, an exit with nothing printed, a missing dist", () => {
  const cases = [
    ["process.kill(process.pid, 'SIGKILL');\n", /tsc was ended by SIGKILL/],
    [
      "console.log('Something tsc never prints');\nprocess.exit(2);\n",
      /unrecognised line: Something tsc never prints/,
    ],
    ["process.exit(1);\n", /tsc exited 1 with no diagnostic/],
  ];
  for (const [body, why] of cases) {
    const dir = demoRepo(CLEAN);
    try {
      fakeTsc(dir, body);
      const r = gate("check-test-types.mjs", dir);
      assert.equal(r.status, 2, `${why}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, why);
      assert.doesNotMatch(r.stdout, /OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const dir = demoRepo(CLEAN);
  try {
    realTsc(dir);
    rmSync(join(dir, "barwise/packages/demo/dist"), { recursive: true });
    const r = gate("check-test-types.mjs", dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /demo has no dist/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
