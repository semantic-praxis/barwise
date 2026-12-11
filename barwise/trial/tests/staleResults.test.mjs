/**
 * The gate refuses rows that no longer describe the inputs on disk
 * (barwise-e0q). The runner refuses to grade a stale tier or stale bundles
 * and exits without writing, which leaves the previous run's rows; a gate
 * that read them printed "0 new, 0 stale -> PASS" over inputs nobody graded.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runGate } from "../lib/gate.mjs";
import { staleRows } from "../lib/paths.mjs";

const NOW = {
  generated: "gen-2",
  bundles: "bun-2",
  manifest: "trial/customers/C03/generated/small/manifest.json",
};
const row = (customer, graded) => ({
  customer,
  tier: "small",
  sprint: 1,
  step: "s",
  status: "pass",
  ...(graded === undefined ? {} : { graded }),
});
const current = (id) => (id === "C09" ? "customer C09 has no generated small tier" : NOW);

test("rows graded against what is on disk now can be judged", () => {
  assert.equal(
    staleRows([row("C03", { generated: "gen-2", bundles: "bun-2" })], current),
    undefined,
  );
});

test("rows graded against an earlier generated tier cannot, and the manifest is named", () => {
  assert.equal(
    staleRows([row("C03", { generated: "gen-1", bundles: "bun-2" })], current),
    `the rows for customer C03 were graded before ${NOW.manifest} was regenerated`,
  );
});

test("rows graded against earlier bundles cannot", () => {
  assert.equal(
    staleRows([row("C03", { generated: "gen-2", bundles: "bun-1" })], current),
    "the rows for customer C03 were graded before the bundles were rebuilt",
  );
});

test("rows that do not record what they were graded against cannot", () => {
  assert.equal(
    staleRows([row("C03", { generated: "gen-2", bundles: "bun-2" }), row("C03")], current),
    "the rows for customer C03 predate the record of what they were graded against",
  );
});

test("a row that names no customer is refused as such", () => {
  const { customer, ...bare } = row("C03", { generated: "gen-2", bundles: "bun-2" });
  assert.equal(customer, "C03");
  assert.equal(staleRows([bare], current), "a row names no customer");
});

test("a customer that cannot be judged at all refuses with its own reason", () => {
  assert.equal(
    staleRows([row("C03", { generated: "gen-2", bundles: "bun-2" }), row("C09", {})], current),
    "customer C09 has no generated small tier",
  );
});

/** Runs the gate in process over planted rows; returns its exit code and stderr. */
function gateIn(rows, staleness) {
  const dir = mkdtempSync(join(tmpdir(), "barwise-gate-stale-"));
  const errors = [];
  const error = console.error;
  console.error = (...a) => errors.push(a.join(" "));
  try {
    const resultsFile = join(dir, "results.json");
    const baselinePath = join(dir, "trial-baseline.json");
    writeFileSync(resultsFile, JSON.stringify({ results: rows }));
    const code = runGate({ resultsFile, baselinePath, write: true, staleness });
    return { code, stderr: errors.join("\n"), wrote: existsSync(baselinePath) };
  } finally {
    console.error = error;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a staleness check that throws is a refusal, not a finding", () => {
  const r = gateIn([row("C03", {})], () => {
    throw new Error("Unexpected end of JSON input");
  });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /checking them failed: Unexpected end of JSON input/);
  assert.equal(r.wrote, false);
});

test("the gate run as a command checks staleness for real, and refuses planted rows", () => {
  // Planted rows under a tier of their own: whatever the state of the
  // bundles and generated tiers on this machine, nothing graded them.
  const tier = `gate-stale-${process.pid}`;
  const results = fileURLToPath(new URL(`../results/${tier}.json`, import.meta.url));
  const madeDir = !existsSync(join(results, ".."));
  mkdirSync(join(results, ".."), { recursive: true });
  try {
    writeFileSync(results, JSON.stringify({ results: [row("C01")] }));
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../lib/gate.mjs", import.meta.url)), "--tier", tier],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`cannot judge the ${tier} results`));
    assert.doesNotMatch(r.stdout, /-> PASS/);
  } finally {
    rmSync(results, { force: true });
    // Only if still empty: a lane may have written into it meanwhile.
    if (madeDir && readdirSync(join(results, "..")).length === 0) rmdirSync(join(results, ".."));
  }
});

test("the gate exits 2 over stale rows, naming why, and writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-gate-stale-"));
  try {
    const resultsFile = join(dir, "results.json");
    const baselinePath = join(dir, "trial-baseline.json");
    writeFileSync(
      resultsFile,
      JSON.stringify({ results: [row("C03", { generated: "gen-1", bundles: "bun-2" })] }),
    );
    const errors = [];
    const error = console.error;
    console.error = (...a) => errors.push(a.join(" "));
    let code;
    try {
      code = runGate({
        resultsFile,
        baselinePath,
        write: true,
        staleness: (rows) => staleRows(rows, current),
      });
    } finally {
      console.error = error;
    }
    assert.equal(code, 2);
    assert.match(
      errors.join("\n"),
      /cannot judge the small results: .*graded before .*manifest\.json was regenerated/,
    );
    assert.equal(existsSync(baselinePath), false, "a refused gate must not write a baseline");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
