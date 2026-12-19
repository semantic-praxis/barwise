/**
 * The CI gate list, parsed out of `.github/workflows/ci.yml`.
 *
 * The steps are DERIVED rather than restated. A hand-copied list would
 * be a must-agree copy with nothing keeping it honest (CLAUDE.md), and
 * it would fail in the specific way that motivated `ci-local.mjs`:
 * silently, by omitting the gate that was about to break.
 *
 * This lives in `lib/` because two callers need the same answer for
 * different reasons. `ci-local.mjs` runs the list; `fault-matrix.mjs`
 * perturbs each entry's environment and reads what it says. Two parsers
 * over one workflow file is the copy the rule forbids, and the drift
 * would be invisible: each would still report OK over its own subset.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** `barwise/scripts/lib` -> `barwise` -> the repo root -> the workflow. */
export const WORKFLOW = resolve(SCRIPTS, "../../.github/workflows/ci.yml");

/**
 * The npm steps ci.yml runs that `fault-matrix` does not, each with why
 * (docs/specs/gate-contract-enforced.spec.md, WS2). The one list of
 * exceptions: the matrix also never runs itself, which fault-matrix.mjs
 * holds by script path. `gates-ci-local.test.mjs` fails on a name here that is not
 * a node gate ci.yml runs, and on a step running `node scripts/...` that
 * the matrix cannot resolve and so would drop unseen.
 */
export const MATRIX_EXCEPTIONS = Object.freeze({
  "test:scripts":
    "a runner of gate tests, not a gate; the matrix reads the gates its cases spawn directly, and a runner's loud skip on a shallow clone reads as a false green (owner, 2026-11-06)",
  audit:
    "npm audit calls the registry, so one registry error across the cwd axis's runs reads as a moved reading on a change that did not cause it; it stays in the on-demand run",
  "check:test-types":
    "it runs tsc over eleven packages, 19s in parallel on four cores, and the matrix runs it in full five times: 99s measured, which would take the matrix past the three minutes gate-refusal-contract states; its git faults are pinned in gates-contract.test.mjs, and an --only reading on 2026-12-11 found 0 findings on every axis (test-type-ratchet.spec.md)",
});

/**
 * Tools the fault matrix's tool axis does not remove, each with why
 * (docs/specs/fault-matrix-axes.spec.md, WS1). The axis perturbs every
 * name a gate's own process execs; a name here is one that gets through
 * its parent-pid rule although the gate is not what depends on it (a
 * transitive call that npm or npx makes on the gate's behalf). Empty
 * because none has been needed; `gates-ci-local.test.mjs` fails on a name here that
 * no gate reaches, so an entry cannot outlive its reason, and the matrix
 * reports one the same way on a full run.
 */
export const TOOL_EXCEPTIONS = Object.freeze({});

/** `npm ci` installs rather than checks. Everything else CI runs, this runs. */
const SKIP = [/^ci$/];

/**
 * Every `run: npm <args>` step in ci.yml, in order, deduplicated.
 *
 * Returns the argument string as CI writes it -- `run test:coverage`,
 * `run audit:specs -- --check` -- so a caller can either hand it to npm
 * verbatim or resolve it against package.json.
 *
 * Throws rather than returning an empty list. Nothing downstream can
 * distinguish "the workflow declares no npm steps" from "the workflow
 * moved and this parsed a file that is not it", and both would read as
 * a clean run over zero gates -- the shape
 * `docs/specs/gate-refusal-contract.spec.md` exists to remove.
 */
export function ciGates(workflow = WORKFLOW) {
  return ciSteps(workflow).map((s) => s.args);
}

/**
 * Every `run: npm <args>` step with the `if:` that guards it, as
 * `{ args, condition, continueOnError }` -- `condition` is `""` for an
 * unguarded step, and `continueOnError` is true only for a step that says
 * `continue-on-error: true`, whose failure CI tolerates. An expression
 * there reads as false: the step may fail CI, so it stays a gate here.
 *
 * The condition is read from the WHOLE step, not the line after `run:`.
 * `test:optimizer` writes its `if:` before its `run:`, every other guarded
 * gate writes it after, and a scan in one direction would read the other
 * as unguarded -- safe, but silently wrong in exactly the way a runner
 * that only ever sees the safe direction cannot show
 * (`docs/specs/ci-local-condition-parity.spec.md`).
 *
 * A step starts at a `- ` at the indent of the first item under `steps:`;
 * deeper dashes (a `with:` list) belong to the step above them.
 */
export function ciSteps(workflow = WORKFLOW) {
  const lines = readFileSync(workflow, "utf8").split("\n");
  const blocks = [];
  let stepIndent = -1;
  let inSteps = false;
  for (const line of lines) {
    if (/^\s*steps:\s*$/.test(line)) {
      inSteps = true;
      continue;
    }
    if (!inSteps) continue;
    const item = /^(\s*)- /.exec(line);
    if (item && stepIndent < 0) stepIndent = item[1].length;
    if (item && item[1].length === stepIndent) blocks.push([]);
    if (blocks.length > 0) blocks[blocks.length - 1].push(line);
  }

  const found = [];
  for (const block of blocks) {
    let args;
    let condition = "";
    let continueOnError = false;
    for (const line of block) {
      const run = /^\s*(?:- )?run: npm (.+?)\s*$/.exec(line);
      if (run) args = run[1];
      const cond = /^\s*(?:- )?if:\s*(.+?)\s*$/.exec(line);
      if (cond) condition = cond[1];
      if (/^\s*(?:- )?continue-on-error:\s*true\s*$/.test(line)) continueOnError = true;
    }
    if (args === undefined || SKIP.some((re) => re.test(args))) continue;
    if (!found.some((s) => s.args === args)) found.push({ args, condition, continueOnError });
  }
  if (found.length === 0) {
    throw new Error(`no 'run: npm ...' steps found in ${workflow}; has the workflow moved?`);
  }
  return found;
}

/**
 * Whether a step's `if:` lets it run for a change of this class.
 *
 * Only the forms ci.yml uses are understood: a comparison of
 * `steps.changes.outputs.docs_only` or `.optimizer` with `'true'` or
 * `'false'`, `github.event_name == 'pull_request'`, and `&&` joins of
 * those, and `${{ !cancelled() }}` alone. The event test is true locally:
 * ci-local runs before a push, and every push from a branch is headed for
 * a pull request, so a PR-only step is one the push will meet
 * (check-tracker-closes, barwise-i61). Anything else answers `run: true` with `understood: false`, because skipping a
 * gate CI will run turns a green local pass into a red push -- the failure
 * the local runner exists to prevent. The caller prints the unknown condition rather than hiding it.
 */
export function shouldRun(condition, cls) {
  if (condition === "") return { run: true, understood: true };
  // A step that runs even after an earlier step failed: locally always, since
  // ci-local is never cancelled. Only this exact form: the bare
  // `!cancelled()` is a YAML tag, which the YAML reader sees as an empty
  // `if:` and the line reader as a condition, and no general `${{ }}`
  // stripping, which would make every wrapped guard read as understood
  // (docs/specs/adr-conformance-model.spec.md, WS3).
  if (condition === "${{ !cancelled() }}") return { run: true, understood: true };
  const outputs = { docs_only: cls.docsOnly, optimizer: cls.optimizer };
  let run = true;
  for (const atom of condition.split("&&").map((s) => s.trim())) {
    if (/^github\.event_name\s*==\s*'pull_request'$/.test(atom)) continue;
    const m = /^steps\.changes\.outputs\.(docs_only|optimizer)\s*(==|!=)\s*'(true|false)'$/.exec(
      atom,
    );
    if (!m) return { run: true, understood: false };
    const equal = String(outputs[m[1]]) === m[3];
    if ((m[2] === "==") !== equal) run = false;
  }
  return { run, understood: true };
}
