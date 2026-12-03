#!/usr/bin/env node
// Blocking dependency-advisory gate -- docs/specs/supply-chain-hardening.spec.md.
//
// Replaces `npm audit --audit-level=high || true` in CI. That form could
// not fail, so the build reported green over 20 high and 2 critical
// advisories for as long as anyone had been reading it. The difference
// here is not the scan -- it is the same `npm audit` -- but that an
// advisory has exactly two fates: fixed, or written down in ACCEPTED
// with a date it stops being acceptable.
//
// Exits 1 on any high/critical advisory that is not accepted, and on any
// acceptance that has expired. Exits 0 otherwise.
//
// Usage: node barwise/scripts/audit-gate.mjs [threshold]
//   threshold: lowest severity that blocks (default "high")

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The npm project root, resolved from this file rather than from cwd.
 *
 * `npm audit` inherits the cwd of whoever spawns it, and from a
 * workspace package it audits that package -- which has no lockfile of
 * its own, so it finds nothing and this gate printed PASS with zero
 * advisories. Worse than the wrong count: with the advisory invisible,
 * its ACCEPTED entry looked stale, and the gate advised deleting the
 * acceptance record for a live high-severity RCE (barwise-987).
 *
 * NOT `REPO_ROOT` from `lib/tracked.mjs`. That is the GIT root, one
 * level above the npm project; `package.json` and the lockfile live
 * here. Importing the wrong one moves the false green rather than
 * removing it. This is `ci-local.mjs`'s spelling, for the same reason
 * it uses it (docs/specs/gate-refusal-contract.spec.md).
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SEVERITY = ["info", "low", "moderate", "high", "critical"];
const threshold = process.argv[2] ?? "high";
const minRank = SEVERITY.indexOf(threshold);
if (minRank < 0) {
  console.error(`audit-gate: unknown severity "${threshold}"`);
  process.exit(2);
}

// Advisories we have looked at and decided not to act on yet.
//
// `expires` is the honesty mechanism, not bookkeeping: an acceptance that
// cannot expire is indistinguishable from the `continue-on-error` this
// gate replaced. Past the date the build fails until someone re-argues
// the entry, whether or not the advisory itself changed.
//
// Every entry needs a reason that would survive being read aloud in a
// post-incident review. "Dev dependency" is not one; "the code path is
// not reachable, and here is why" is.
const ACCEPTED = [
  {
    ghsa: "GHSA-5c6j-r48x-rmvq",
    package: "serialize-javascript",
    // Re-argued 2026-12-03 (owner), when the first date passed. What
    // changed: mocha 12 declares the fixed major. What did not:
    // @vscode/test-cli 0.0.15 (latest) still requires mocha ^11.7.6.
    expires: "2027-02-01",
    reason: "RCE via RegExp.flags. Reachable only through mocha, which only "
      + "@vscode/test-cli depends on, which only `npm run test:integration` "
      + "in packages/vscode runs -- a command CI does not run and that "
      + "executes our own test files. No fix in range: mocha 11.8.0, the "
      + "latest that @vscode/test-cli 0.0.15 accepts (^11.7.6), declares "
      + "serialize-javascript ^6.0.2 and the fix is 7.1.0. mocha 12 declares "
      + "^7.1.1, so the route is @vscode/test-cli moving to mocha 12; "
      + "forcing the major under mocha 11 was rejected in "
      + "supply-chain-hardening.spec.md. Revisit when @vscode/test-cli "
      + "widens its mocha range.",
  },
];

// Refuse rather than answer a question about the wrong directory.
// `npm audit` on a tree with no manifest reports zero vulnerabilities
// and exits cleanly, which is indistinguishable from a healthy scan --
// so the precondition is checked here, where the difference is still
// visible. Exit 2 is "could not answer", the state `mutate.mjs`
// established and this gate already uses for an unparseable report.
const MANIFEST = join(ROOT, "package.json");
const LOCKFILE = join(ROOT, "package-lock.json");
if (!existsSync(MANIFEST) || !existsSync(LOCKFILE)) {
  console.error(
    `audit-gate: no npm project at ${ROOT} -- `
      + `${existsSync(MANIFEST) ? "package-lock.json" : "package.json"} is missing.\n`
      + "Refusing rather than reporting an empty scan as PASS.",
  );
  process.exit(2);
}

const res = spawnSync("npm", ["audit", "--json"], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});

// `npm audit` exits non-zero whenever it finds anything, so the exit code
// says nothing about whether the scan succeeded. Unparseable stdout does.
let report;
try {
  report = JSON.parse(res.stdout);
} catch {
  console.error("audit-gate: could not parse `npm audit --json` output.");
  console.error(res.stderr?.trim() || res.stdout?.slice(0, 2000) || "(no output)");
  process.exit(2);
}

if (report.error) {
  console.error(`audit-gate: npm audit failed -- ${report.error.summary ?? "unknown error"}`);
  process.exit(2);
}

// Flatten to advisories rather than to the packages npm groups them
// under. A package's own severity is a rollup of its dependencies', so
// gating on packages would demand a separate acceptance for every
// intermediate hop (mocha, @vscode/test-cli) that carries no advisory of
// its own. Accepting the advisory clears the whole chain at once.
const advisories = new Map();
for (const entry of Object.values(report.vulnerabilities ?? {})) {
  for (const via of entry.via ?? []) {
    if (typeof via === "string") continue; // a rollup edge, not an advisory
    const ghsa = (via.url ?? "").split("/").pop() || via.source;
    if (!advisories.has(ghsa)) {
      advisories.set(ghsa, {
        ghsa,
        package: via.name ?? entry.name,
        severity: via.severity ?? "info",
        title: via.title ?? "",
        url: via.url ?? "",
      });
    }
  }
}

const blocking = [...advisories.values()]
  .filter((a) => SEVERITY.indexOf(a.severity) >= minRank)
  .sort((a, b) => SEVERITY.indexOf(b.severity) - SEVERITY.indexOf(a.severity));

const today = new Date().toISOString().slice(0, 10);
const accepted = [];
const unreviewed = [];
const expired = [];

for (const advisory of blocking) {
  const exception = ACCEPTED.find((e) => e.ghsa === advisory.ghsa);
  if (!exception) unreviewed.push(advisory);
  else if (exception.expires < today) expired.push({ advisory, exception });
  else accepted.push({ advisory, exception });
}

// Stale acceptances warn rather than fail. An entry goes stale exactly
// when upstream ships the fix, and turning that into a red build teaches
// people to distrust the gate.
const stale = ACCEPTED.filter((e) => !advisories.has(e.ghsa));

const counts = report.metadata?.vulnerabilities ?? {};
const below = SEVERITY.slice(0, minRank).reduce((n, s) => n + (counts[s] ?? 0), 0);

const line = (a) => `  ${a.severity.padEnd(8)} ${a.package.padEnd(28)} ${a.ghsa}\n    ${a.title}`;

console.log(`audit-gate: blocking at severity >= ${threshold}`);
console.log(`  ${below} advisory/advisories below threshold (not gated)\n`);

for (const { advisory, exception } of accepted) {
  console.log(`ACCEPTED until ${exception.expires}:`);
  console.log(line(advisory));
  console.log();
}

for (const { advisory, exception } of expired) {
  console.error(`EXPIRED ${exception.expires} -- re-argue this entry or fix it:`);
  console.error(line(advisory));
  console.error();
}

for (const advisory of unreviewed) {
  console.error("UNREVIEWED:");
  console.error(line(advisory));
  console.error(`    ${advisory.url}`);
  console.error();
}

for (const exception of stale) {
  console.log(
    `note: acceptance for ${exception.ghsa} (${exception.package}) matches no current `
      + "advisory -- it can be deleted from ACCEPTED.",
  );
}

if (expired.length || unreviewed.length) {
  console.error(
    `audit-gate: FAIL -- ${unreviewed.length} unreviewed, ${expired.length} expired.\n`
      + "Fix the advisory, or add it to ACCEPTED in this file with a reason and an "
      + "expiry date.",
  );
  process.exit(1);
}

console.log(`audit-gate: PASS -- ${accepted.length} accepted, 0 unreviewed.`);
