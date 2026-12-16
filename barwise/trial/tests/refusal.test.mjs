/**
 * "A gate that cannot see its input must not print PASS"
 * (docs/specs/gate-refusal-contract.spec.md). The lane has four ways to
 * be unable to answer -- an unknown tier, no such customer, a tier that
 * was never generated, and no results to gate -- and each must exit 2,
 * not 0 (which would read as "the product is fine") and not 1 (which is
 * this lane's code for "a finding regressed"). A fifth, results that no
 * longer describe the inputs on disk, is in staleResults.test.mjs.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runGate } from "../lib/gate.mjs";

const LIB = fileURLToPath(new URL("../lib/", import.meta.url));
const run = (script, ...args) =>
  spawnSync(process.execPath, [join(LIB, script), ...args], { encoding: "utf8" });

test("an unknown tier is refused, and names the tiers", () => {
  const r = run("run.mjs", "offline", "--tier", "no-such-tier");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /small, medium, enterprise/);
});

test("no such customer is refused, and says where it looked", () => {
  const r = run("run.mjs", "offline", "--customer", "C99");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no customer packages/);
});

test("a tier that was never generated is refused, and names the command that makes it", () => {
  // Make the condition rather than hoping for it. The first version of
  // this test asserted against whichever tiers happened to exist, so it
  // passed or failed on the order the suite ran in, and it graded a
  // generated tier as "the refusal branch was not exercised".
  const generated = fileURLToPath(
    new URL("../customers/C01-hospital/generated/medium", import.meta.url),
  );
  const parked = existsSync(generated)
    ? join(mkdtempSync(join(tmpdir(), "trial-tier-")), "medium")
    : null;
  if (parked) renameSync(generated, parked);
  try {
    const r = run("run.mjs", "offline", "--customer", "C01", "--tier", "medium");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /trial:generate/);
  } finally {
    if (parked) renameSync(parked, generated);
  }
});

test("gating a tier with no results is refused, not reported as a pass", () => {
  // A tier name nothing has written, rather than moving the real
  // results/small.json aside: a lane running at the same time writes that
  // file, and restoring the parked copy would silently discard its run.
  const r = run("gate.mjs", "--tier", `never-run-${process.pid}`);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no results/);
  assert.doesNotMatch(r.stdout, /PASS/);
});

// Two more ways the lane could not answer but said nothing, both from a
// Copilot review of PR #509.

test("an unknown sprint is refused, not run as an empty no-op over stale results", () => {
  // `--sprint typo` became [NaN]: no sprint matched, the previous results
  // file stayed on disk, and the gate read it and passed. A typo has to
  // refuse, or the lane certifies a run it never made.
  const r = run("run.mjs", "offline", "--tier", "small", "--sprint", "typo");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown sprint/i);
  assert.match(r.stderr, /known sprints are/i);
});

test("a sprint outside the known set is refused even when it is a number", () => {
  const r = run("run.mjs", "offline", "--tier", "small", "--sprint", "9");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown sprint/i);
});

/**
 * Run the gate over a results fixture under a tier name of its own, so no
 * row of the real baseline is in scope and the real results/small.json is
 * never read. In process, with the staleness check answered "current": the
 * rows are planted, not graded, so whether they still describe the inputs
 * on disk is not this question (staleResults.test.mjs asks it). The
 * earlier versions spawned gate.mjs over a file written into results/,
 * which failed with ENOENT on a clean checkout and, parked aside, could
 * discard a lane writing small.json at the same time.
 */
const TEST_TIER = `gate-test-${process.pid}`;

function gateOver(rows) {
  const dir = mkdtempSync(join(tmpdir(), "barwise-gate-refusal-"));
  const lines = { out: [], err: [] };
  const { log, error } = console;
  console.log = (...a) => lines.out.push(a.join(" "));
  console.error = (...a) => lines.err.push(a.join(" "));
  try {
    const resultsFile = join(dir, "results.json");
    writeFileSync(resultsFile, JSON.stringify({ results: rows }));
    const status = runGate({ tier: TEST_TIER, resultsFile, staleness: () => undefined });
    return { status, stdout: lines.out.join("\n"), stderr: lines.err.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
    rmSync(dir, { recursive: true, force: true });
  }
}

// The fixture's own tier, so no row of the real baseline (keyed by tier)
// is in scope: with tier "small", the gate saw C01's other sprint-6 rows
// missing from the fixture and reported them VANISHED.
const row = (step, extra) => ({ customer: "C01", tier: TEST_TIER, sprint: 6, step, ...extra });

test("an authoring failure refuses the gate instead of passing with a printed note", () => {
  // A persona rubric that no longer passes on its own kernel means the
  // customer package is invalid, so the lane cannot say anything about the
  // product. The row was printed as AUTHORING and then ignored, and the
  // same run reported PASS and exited 0.
  const r = gateOver([
    row("fixture:kernel", {
      status: "fail",
      severity: "authoring",
      detail: "the persona rubric does not pass on its own kernel",
    }),
  ]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /AUTHORING/);
  assert.doesNotMatch(r.stdout, /-> PASS/);
});

test("a step the lane could not answer refuses the gate instead of passing", () => {
  const r = gateOver([
    row("fixture:blind", { status: "could_not_answer", detail: "no importer to read it back" }),
  ]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /NEW BLIND/);
  assert.match(r.stdout, /COULD NOT ANSWER/);
});

test("a regression outranks a blind spot: the gate exits 1, not 2", () => {
  // A found regression is a definite answer and the more actionable one;
  // reporting it as "could not answer" hides it behind uncertainty.
  const r = gateOver([
    row("fixture:blind", { status: "could_not_answer", detail: "no importer" }),
    row("fixture:regressed", { status: "fail", severity: "S1", detail: "silently dropped" }),
  ]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /NEW FINDING/);
  assert.match(r.stdout, /NEW BLIND/);
});

test("a bundle older than a package input is refused before anything is graded", () => {
  // PR #572 review: the staleBundles unit tests pass with the refusal
  // block in run.mjs deleted, so this drives the real offline path. It
  // moves one real input's mtime ahead of both bundles and restores the
  // exact original in `finally` -- no content changes, and no file is
  // created, whose directory mtime could not be put back.
  const input = fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url));
  const { atime, mtime } = statSync(input);
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
  utimesSync(input, future, future);
  try {
    const r = run("run.mjs", "offline", "--customer", "C01", "--sprint", "1");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /older than .*packages\/core\/src\/index\.ts/);
    assert.match(r.stderr, /--workspace=@barwise\/cli bundle/);
  } finally {
    utimesSync(input, atime, mtime);
  }
});

test("a generated tier whose generator changed is refused, and names the command that regenerates it", () => {
  // trial:offline grades the files trial:generate last wrote. A generator
  // fix was once "verified" by a run over the previous output, and the rows
  // it retires still failed with nothing said. Generate the tier here, so
  // the condition does not depend on what an earlier run left on disk, then
  // make the recorded input hash disagree with the generator on disk -- no
  // source file is touched.
  const gen = run("run.mjs", "generate", "--customer", "C01", "--tier", "small");
  assert.equal(gen.status, 0, gen.stderr);
  const manifestPath = fileURLToPath(
    new URL("../customers/C01-hospital/generated/small/manifest.json", import.meta.url),
  );
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.inputs["trial/lib/generators/ddl.mjs"] = "0000000000000000";
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const r = run("run.mjs", "offline", "--customer", "C01", "--tier", "small", "--sprint", "1");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /generated before trial\/lib\/generators\/ddl\.mjs changed/);
  assert.match(r.stderr, /trial:generate -- --customer C01 --tier small/);
  const again = run("run.mjs", "generate", "--customer", "C01", "--tier", "small");
  assert.equal(again.status, 0, again.stderr);
});
