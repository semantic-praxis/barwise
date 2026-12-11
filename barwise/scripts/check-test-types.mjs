#!/usr/bin/env node
/**
 * The test type-check ratchet (barwise-944).
 *
 * Every package but vscode excludes its tests from its tsconfig, lint is not
 * type-aware, and vitest transpiles without checking, so a type annotation in
 * a test was decoration: a test asserting a shape the source no longer had
 * (PR #448), wrong-case `RingType` literals that ran green, an import of a
 * type the module does not export. This runs tsc over each package's tests
 * under its `tsconfig.tests.json` and compares the errors with
 * `test-types-baseline.json`, which records the ~790 that existed when the
 * ratchet started.
 *
 * Exit 0 when the run matches the baseline, 1 on a new or higher row (an
 * error the baseline does not allow) or a gone or lower one (a fix the
 * baseline has not recorded), 2 when it could not answer
 * (docs/adr/gate-refusal-contract.md).
 *
 * A row is package + file + error code, with a count. No line number, so an
 * edit above an error does not move its row; no message, because a message
 * names types and properties, and a rename in source or a TypeScript upgrade
 * would move hundreds of rows at once. The price is that an error fixed and
 * another of the same code added in the same file cancel out; the spec names
 * it under Risks.
 *
 * `--write` only lowers. It is the command a fixing change runs, so it must
 * not also be the command that lets a new error in: a run with a row or count
 * above the baseline is refused. The one write that raises is the first,
 * with no baseline file yet. A raise after that is a hand edit with a note
 * saying why, which is rare and visible in the diff.
 *
 * Spec: docs/specs/test-type-ratchet.spec.md.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const GATE = "check-test-types";

/** Packages left out, each with why. */
export const EXCLUDED = Object.freeze({
  vscode:
    "its own tsconfig.json includes tests/** and CI runs its `check` step (vscode-typecheck-in-ci.spec.md)",
});

/** The note the first write gives every row. */
export const START_NOTE = "recorded at the ratchet's start (barwise-944)";

const DIAGNOSTIC = /^(.+)\((\d+),(\d+)\): error TS(\d+): (.*)$/;
const GLOBAL = /^error TS(\d+): (.*)$/;

/**
 * Parse tsc's `--pretty false` output for one package.
 *
 * A diagnostic starts at column 0; an indented line is tsc's elaboration of
 * the diagnostic above it, not a refusal. Anything else unindented -- a global
 * error with no file, or a line this parser does not recognise -- means the
 * reading is not one this gate understands, so it is returned as a refusal
 * rather than skipped: a skipped line could be an error the gate then never
 * counts.
 *
 * Paths are printed relative to the cwd tsc ran in, which is the package
 * directory; they are normalised to barwise/-relative so a row names the same
 * file whichever package's run reported it.
 *
 * @param {string} output tsc's stdout and stderr together.
 * @param {string} pkgDir Absolute path of the package tsc ran in.
 * @param {string} barwiseDir Absolute path of barwise/.
 * @returns {{ diagnostics: {file: string, line: number, code: number, message: string}[], refusals: string[] }}
 */
export function parseTsc(output, pkgDir, barwiseDir) {
  const diagnostics = [];
  const refusals = [];
  for (const line of output.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    if (/^\s/.test(line)) {
      if (diagnostics.length === 0) {
        refusals.push(`continuation with no diagnostic: ${line.trim()}`);
      }
      continue;
    }
    const d = DIAGNOSTIC.exec(line);
    if (d) {
      const file = relative(barwiseDir, resolve(pkgDir, d[1])).split(sep).join("/");
      diagnostics.push({ file, line: Number(d[2]), code: Number(d[4]), message: d[5] });
      continue;
    }
    const g = GLOBAL.exec(line);
    refusals.push(g ? `error with no file: TS${g[1]} ${g[2]}` : `unrecognised line: ${line}`);
  }
  return { diagnostics, refusals };
}

/** The row id for one diagnostic. */
export function rowId(pkg, file, code) {
  return `${pkg}::${file}::TS${code}`;
}

/**
 * Group one package's diagnostics into rows.
 *
 * @returns {Map<string, {package: string, file: string, code: string, count: number, shown: string[]}>}
 *   `shown` is for printing a failing row and is never stored.
 */
export function toRows(pkg, diagnostics, into = new Map()) {
  for (const d of diagnostics) {
    const id = rowId(pkg, d.file, d.code);
    const row = into.get(id)
      ?? { package: pkg, file: d.file, code: `TS${d.code}`, count: 0, shown: [] };
    row.count += 1;
    row.shown.push(`${d.file}:${d.line} TS${d.code} ${d.message}`);
    into.set(id, row);
  }
  return into;
}

/**
 * Compare a run's rows with the baseline's.
 *
 * @param {Record<string, {count: number, note?: unknown}>} baseline
 * @param {Map<string, {count: number}>} run
 * @returns {{ raised: string[], lowered: string[], unreadable: string[] }}
 *   `raised`: new rows and rows above their count. `lowered`: rows gone or
 *   below their count. `unreadable`: baseline rows the gate refuses on, each
 *   with why -- no usable note (a row nobody explained is a raise nobody
 *   reviewed), or a count that is not a positive whole number, which would
 *   compare false both ways and let any number of errors through.
 */
export function compareRows(baseline, run) {
  const raised = [];
  const lowered = [];
  const unreadable = [];
  for (const [id, base] of Object.entries(baseline)) {
    if (!Number.isInteger(base?.count) || base.count < 1) {
      unreadable.push(`${id}: count is not a positive whole number`);
    }
    if (typeof base?.note !== "string" || base.note.trim() === "") {
      unreadable.push(`${id}: no note`);
    }
  }
  for (const [id, row] of run) {
    const base = baseline[id];
    if (base === undefined || row.count > base.count) raised.push(id);
  }
  for (const [id, base] of Object.entries(baseline)) {
    const row = run.get(id);
    if (row === undefined || row.count < base.count) lowered.push(id);
  }
  return { raised: raised.sort(), lowered: lowered.sort(), unreadable: unreadable.sort() };
}

/**
 * Packages whose `tsconfig.tests.json` differs from the first one's.
 *
 * The eleven files are one decision written eleven times, so they are held
 * equal here rather than trusted to stay so (root CLAUDE.md, must-agree
 * copies): a package that quietly drops the `tests/types/**` exclude, or
 * adds `vitest.config.ts`, would change what its rows mean.
 *
 * @param {Record<string, string>} configs package -> file text
 * @returns {string[]}
 */
export function configsThatDiffer(configs) {
  const entries = Object.entries(configs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return [];
  const canon = (text) => JSON.stringify(JSON.parse(text));
  const first = canon(entries[0][1]);
  return entries.filter(([, text]) => canon(text) !== first).map(([pkg]) => pkg);
}

/**
 * The baseline's rows, refusing a file that parses but has no `errors`
 * object: read as empty, it would report every error as new (exit 1) when
 * the gate could not read its own input.
 *
 * @returns {Record<string, Record<string, unknown>> | undefined} undefined when absent.
 */
function readBaseline(path) {
  if (!existsSync(path)) return undefined;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    refuse([`test-types-baseline.json does not parse: ${error.message}`]);
  }
  const rows = parsed?.errors;
  if (rows === null || typeof rows !== "object" || Array.isArray(rows)) {
    refuse(["test-types-baseline.json has no `errors` object"]);
  }
  return rows;
}

/**
 * The packages to check: those with tracked files under `tests/`, minus the
 * excluded ones.
 *
 * @param {string[]} files Tracked paths, repo-root-relative.
 */
export function packagesWithTests(files) {
  const found = new Set();
  for (const f of files) {
    const m = /^barwise\/packages\/([^/]+)\/tests\//.exec(f);
    if (m && !(m[1] in EXCLUDED)) found.add(m[1]);
  }
  return [...found].sort();
}

/** The workspace packages, from their tracked package.json files. */
export function workspacePackages(files) {
  const found = new Set();
  for (const f of files) {
    const m = /^barwise\/packages\/([^/]+)\/package\.json$/.exec(f);
    if (m && !(m[1] in EXCLUDED)) found.add(m[1]);
  }
  return [...found].sort();
}

/** Newest mtime of any file under `dir`, or 0 when it has none. */
function newestMtime(dir) {
  if (!existsSync(dir)) return 0;
  let newest = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const t = statSync(join(entry.parentPath, entry.name)).mtimeMs;
    if (t > newest) newest = t;
  }
  return newest;
}

/**
 * Run tsc for one package.
 *
 * @returns {Promise<{status: number | null, signal: string | null, output: string, error?: string}>}
 */
function runTsc(tsc, pkgDir) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [tsc, "-p", "tsconfig.tests.json", "--pretty", "false"], {
      cwd: pkgDir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    // Collected apart and decoded as text, so a chunk boundary cannot split a
    // multibyte character and a stderr write cannot land inside a stdout line.
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (t) => (out += t));
    child.stderr.setEncoding("utf8").on("data", (t) => (err += t));
    const output = () => `${out}\n${err}`;
    child.on(
      "error",
      (e) => done({ status: null, signal: null, output: output(), error: e.message }),
    );
    child.on("close", (status, signal) => done({ status, signal, output: output() }));
  });
}

/** Run `jobs` with at most `width` at once, keeping their order. */
async function pool(jobs, width) {
  const results = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, worker));
  return results;
}

function refuse(lines) {
  process.stderr.write(`${GATE}: could not answer.\n${lines.map((l) => `  ${l}\n`).join("")}`);
  process.exit(2);
}

const BASELINE_COMMENT = "Test type errors, from scripts/check-test-types.mjs "
  + "(npm run check:test-types; CI runs it after the build). One row per package, "
  + "file and error code, with a count. A new row or a higher count fails; a gone row "
  + "or a lower count fails too, until `--write` lowers it in the same change. "
  + "`--write` never raises: a raise is a hand edit with a note saying why. "
  + "Spec: docs/specs/test-type-ratchet.spec.md.";

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const unknown = args.filter((a) => a !== "--write");
  if (unknown.length > 0) refuse([`unknown argument(s): ${unknown.join(" ")}`]);

  // Imported here, not at the top, so importing this module for its pure
  // functions does not call git; running it resolves the root first, and a
  // broken or empty git refuses before anything else prints.
  const { REPO_ROOT, trackedFiles, untrackedInputs } = await import("./lib/tracked.mjs");
  const { mergeBaselineRows } = await import("./lib/baseline-merge.mjs");

  const barwiseDir = join(REPO_ROOT, "barwise");
  const baselinePath = join(barwiseDir, "test-types-baseline.json");
  const tsc = join(barwiseDir, "node_modules", "typescript", "bin", "tsc");
  const files = trackedFiles();

  const packages = packagesWithTests(files);
  if (packages.length === 0) {
    refuse(["git lists no tracked test file under barwise/packages/*/tests/"]);
  }

  const problems = [];
  for (const pkg of packages) {
    if (!files.includes(`barwise/packages/${pkg}/tsconfig.tests.json`)) {
      problems.push(`${pkg} has tracked tests but no tracked tsconfig.tests.json`);
    }
  }
  for (const pkg of workspacePackages(files)) {
    if (!existsSync(join(barwiseDir, "packages", pkg, "dist"))) {
      problems.push(
        `${pkg} has no dist; run \`npm run build\` first (tsc reads dependencies from dist)`,
      );
    }
  }
  const configs = {};
  for (const pkg of packages) {
    const path = join(barwiseDir, "packages", pkg, "tsconfig.tests.json");
    if (existsSync(path)) configs[pkg] = readFileSync(path, "utf8");
  }
  for (const pkg of configsThatDiffer(configs)) {
    problems.push(`${pkg}'s tsconfig.tests.json differs from the others; they are one decision`);
  }
  if (!existsSync(tsc)) problems.push(`no TypeScript compiler at ${relative(REPO_ROOT, tsc)}`);
  if (problems.length > 0) refuse(problems);

  // tsc reads the disk, not git's index, so an untracked file under src/ or
  // tests/ IS checked here and counted -- and CI, which lacks it, will not
  // see it. That is the opposite of the other gates' blind spot, so this
  // gate words it itself rather than through tracked.mjs's notices.
  const inSource = (f) => /\/(src|tests)\/.*\.tsx?$/.test(f) && !/\/tests\/types\//.test(f);
  const untracked = packages.flatMap((pkg) =>
    untrackedInputs({ pathspec: `barwise/packages/${pkg}`, suffix: "", include: inSource })
  );
  if (write) {
    if (untracked.length > 0) {
      refuse([
        "refusing to write while files tsc reads are untracked; their errors would be",
        "counted here and missing in CI. `git add` them or move them aside:",
        ...untracked,
      ]);
    }
    const stale = workspacePackages(files).filter((pkg) => {
      const dir = join(barwiseDir, "packages", pkg);
      return newestMtime(join(dir, "src")) > newestMtime(join(dir, "dist"));
    });
    if (stale.length > 0) {
      refuse([
        `refusing to write: dist is older than src in ${stale.join(", ")}.`,
        "Counts measured against a stale build are not the ones CI sees; run `npm run build` first.",
        "If the build is current and only src's timestamps moved (a checkout or a stash),",
        "the build will not rewrite dist: delete that package's dist and build again.",
      ]);
    }
  } else {
    for (const f of untracked) console.log(`${GATE}: counted here, not in CI (untracked): ${f}`);
  }

  const started = Date.now();
  const results = await pool(
    packages.map((pkg) => () => runTsc(tsc, join(barwiseDir, "packages", pkg))),
    availableParallelism(),
  );

  const run = new Map();
  const failures = [];
  packages.forEach((pkg, i) => {
    const r = results[i];
    if (r.error) return failures.push(`${pkg}: tsc could not be started: ${r.error}`);
    if (r.status === null) {
      return failures.push(`${pkg}: tsc was ended by ${r.signal ?? "an unknown cause"}`);
    }
    const { diagnostics, refusals } = parseTsc(
      r.output,
      join(barwiseDir, "packages", pkg),
      barwiseDir,
    );
    for (const x of refusals) failures.push(`${pkg}: ${x}`);
    if (r.status !== 0 && diagnostics.length === 0 && refusals.length === 0) {
      failures.push(`${pkg}: tsc exited ${r.status} with no diagnostic`);
    }
    toRows(pkg, diagnostics, run);
  });
  if (failures.length > 0) refuse(failures);
  const seconds = Math.round((Date.now() - started) / 1000);
  const errorCount = [...run.values()].reduce((n, r) => n + r.count, 0);

  const fresh = {};
  for (const [id, r] of run) {
    fresh[id] = { package: r.package, file: r.file, code: r.code, count: r.count };
  }

  if (write) {
    const read = readBaseline(baselinePath);
    const exists = read !== undefined;
    const existing = read ?? {};
    if (exists) {
      const { raised, unreadable } = compareRows(existing, run);
      if (unreadable.length > 0) refuse(["baseline row(s) the gate cannot read:", ...unreadable]);
      if (raised.length > 0) {
        refuse([
          "refusing to write: the run has errors the baseline does not allow, and --write only lowers.",
          ...raised.flatMap((id) => [id, ...run.get(id).shown.map((s) => `  ${s}`)]),
          "Fix them; a raise is a hand edit of test-types-baseline.json with a note saying why.",
        ]);
      }
    }
    const { rows, dropped } = mergeBaselineRows({
      fresh,
      existing,
      preserve: { note: exists ? "" : START_NOTE },
    });
    writeFileSync(
      baselinePath,
      JSON.stringify({ $comment: BASELINE_COMMENT, errors: rows }, null, 2) + "\n",
    );
    console.log(
      `${GATE}: wrote ${
        Object.keys(rows).length
      } row(s), ${errorCount} error(s), to test-types-baseline.json`
        + (dropped.length > 0 ? ` -- ${dropped.length} row(s) gone` : ""),
    );
    return;
  }

  const baseline = readBaseline(baselinePath);
  if (baseline === undefined) {
    refuse(["no test-types-baseline.json; the first `--write` records one"]);
  }
  const { raised, lowered, unreadable } = compareRows(baseline, run);
  if (unreadable.length > 0) {
    refuse(["baseline row(s) the gate cannot read (a raise says why in its note):", ...unreadable]);
  }

  const out = [];
  for (const id of raised) {
    const was = baseline[id]?.count ?? 0;
    out.push(`NEW ${id}: ${run.get(id).count} error(s), baseline allows ${was}`);
    for (const s of run.get(id).shown) out.push(`    ${s}`);
  }
  for (const id of lowered) {
    out.push(
      `STALE ${id}: baseline records ${baseline[id].count}, the run has ${run.get(id)?.count ?? 0}`,
    );
  }
  if (out.length > 0) {
    if (lowered.length > 0) {
      out.push("Lower the baseline in this change: npm run check:test-types -- --write");
    }
    console.error(`${GATE} failed:\n${out.map((l) => `  ${l}`).join("\n")}`);
    process.exit(1);
  }
  console.log(
    `${GATE}: ${errorCount} error(s) in ${run.size} row(s) across ${packages.length} package(s) match the baseline (${seconds}s). OK`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // A throw is a reading this gate did not plan for, so it is a refusal, not
  // a finding: an unhandled rejection would exit 1 with a stack trace.
  main().catch((error) => refuse([error instanceof Error ? error.message : String(error)]));
}
