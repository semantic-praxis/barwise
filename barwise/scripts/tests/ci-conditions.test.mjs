/**
 * `ci:local` runs the gates CI runs for a change, not every gate CI has
 * (barwise-954, docs/specs/ci-local-condition-parity.spec.md).
 *
 * Three layers, tested apart because each fails differently:
 *
 *   - `classify`, shared with ci.yml's detect step. A wrong answer here is a
 *     CI bug too, so the boundary the shell guarded (an empty diff is NOT
 *     docs-only) is pinned.
 *   - `shouldRun`, which must run any gate whose `if:` it cannot read. A
 *     test that only ever saw recognised conditions could not show that.
 *   - `ciSteps`, which must read an `if:` written before its `run:` as well
 *     as after. Before-run is how `test:optimizer` is written; a forward
 *     scan would read it as unguarded, which is the SAFE direction -- so it
 *     is pinned here rather than left for nothing to notice.
 *
 * The end-to-end cases run the real `ci-local.mjs --list` inside a
 * throwaway repository and derive their expected counts from the real
 * ci.yml, so adding a gate does not break them and a classifier that
 * silently matches nothing does.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { classify } from "../lib/changed-class.mjs";
import { ciSteps, shouldRun, WORKFLOW } from "../lib/ci-gates.mjs";
import { ciStepOccurrences } from "../lib/ci-occurrences.mjs";
import { ciLocalLibs } from "./ci-local-files.mjs";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("classify: an empty change is not docs-only, as the shell's [ -n ] guard had it", () => {
  assert.deepEqual(classify([]), { docsOnly: false, optimizer: false });
});

test("classify: Markdown and .beads/ only is docs-only; one source file is not", () => {
  assert.equal(
    classify(["barwise/docs/NORMA_VS_ORM_YAML.md", ".beads/issues.jsonl"]).docsOnly,
    true,
  );
  assert.equal(
    classify(["barwise/docs/NORMA_VS_ORM_YAML.md", "barwise/packages/core/src/x.ts"]).docsOnly,
    false,
  );
  // A .md suffix is required, not a .md substring.
  assert.equal(classify(["notes.md.bak"]).docsOnly, false);
});

test("classify: an ADR is Markdown but not docs-only, so check:adr-tests runs when one changes", () => {
  assert.equal(classify(["barwise/docs/adr/determinism-in-core.md"]).docsOnly, false);
  assert.equal(classify(["barwise/docs/adr/x.md", "README.md"]).docsOnly, false);
  assert.equal(classify(["barwise/docs/specs/x.spec.md"]).docsOnly, true);
  // The index of ADRs is not one, as isAdr has it.
  assert.equal(classify(["barwise/docs/adr/README.md"]).docsOnly, true);
});

test("classify: Markdown a test reads is not docs-only, so the test runs (barwise-esc)", () => {
  // Every tracked Markdown path a package test quotes, from the repo root or
  // from barwise/: the docs tests resolve their guides that way. A quoted
  // name that is no tracked file (a temp file, a fixture name) is not one.
  const root = resolve(SCRIPTS, "..", "..");
  const git = (...args) =>
    execFileSync("git", ["ls-files", "-z", ...args], { cwd: root, encoding: "utf8" })
      .split("\0").filter(Boolean);
  const tracked = new Set(git("*.md"));
  const read = new Set();
  for (const file of git("barwise/packages/*/tests/**").filter((f) => /\.[mc]?[jt]sx?$/.test(f))) {
    for (
      const [, path] of readFileSync(join(root, file), "utf8").matchAll(/["']([^"'\s$]+\.md)["']/g)
    ) {
      for (const candidate of [path, `barwise/${path}`]) {
        if (tracked.has(candidate)) read.add(candidate);
      }
    }
  }
  // The scan itself is checked: the docs tests' guides must be among what it found.
  for (
    const p of [
      "README.md",
      "GETTING_STARTED.md",
      "barwise/docs/CLI.md",
      "barwise/docs/tutorial/order-fulfillment.md",
    ]
  ) {
    assert.ok(read.has(p), `the scan did not find ${p}`);
  }
  for (const p of read) assert.equal(classify([p]).docsOnly, false, p);
  // Markdown read by directory, or by a path built at run time, which the
  // scan cannot see: the promptlab evals and llm fixtures, and what the
  // script tests copy into their fixture repositories.
  for (
    const p of [
      "barwise/packages/promptlab/evals/clinic-appointments.transcript.md",
      "barwise/packages/llm/tests/fixtures/transcripts/order-management.md",
      "CLAUDE.md",
      "REVIEW.md",
      "barwise/docs/ARCHITECTURE.md",
      "barwise/packages/core/CLAUDE.md",
      "barwise/packages/vscode/CLAUDE.md",
    ]
  ) {
    assert.ok(tracked.has(p), `${p} is not a tracked file`);
    assert.equal(classify([p]).docsOnly, false, p);
  }
  // Prose no test reads stays docs-only.
  for (const p of ["barwise/docs/NORMA_VS_ORM_YAML.md", "barwise/optimizer/CLAUDE.md"]) {
    assert.ok(tracked.has(p), `${p} is not a tracked file`);
    assert.equal(classify([p]).docsOnly, true, p);
  }
});

test("classify: the vendored Ossie schema README is not docs-only, so the pin test runs", () => {
  // It names the commit pin.json records, and the formats test that holds the
  // two to each other runs only when test:coverage does (adr-batch9-enforcers WS3).
  assert.equal(classify(["barwise/packages/formats/schemas/ossie/README.md"]).docsOnly, false);
  assert.equal(
    classify(["barwise/packages/formats/tests/fixtures/ossie/README.md"]).docsOnly,
    true,
  );
});

test("classify: the coverage inventory is not docs-only, so the build and check:eval-coverage run", () => {
  // It is one of check:eval-coverage's three inputs and the gate needs the
  // build, so an inventory-only change must not be classed docs-only; a
  // neighbouring spec still is (adr-batch9-enforcers WS5).
  assert.equal(
    classify(["barwise/docs/specs/constraint-extraction-coverage.spec.md"]).docsOnly,
    false,
  );
  assert.equal(classify(["barwise/docs/specs/eval-transcript-realism.spec.md"]).docsOnly, true);
});

test("classify: optimizer fires on the lane or the CLI it shells out to, and nothing else", () => {
  assert.equal(classify(["barwise/optimizer/CLAUDE.md"]).optimizer, true);
  assert.equal(classify(["barwise/packages/cli/src/index.ts"]).optimizer, true);
  assert.equal(classify(["barwise/packages/core/src/x.ts"]).optimizer, false);
  // Anchored at the repo root: a nested path with the same name is not it.
  assert.equal(classify(["docs/barwise/optimizer/x.md"]).optimizer, false);
});

const DOCS = { docsOnly: true, optimizer: false };
const CODE = { docsOnly: false, optimizer: false };
const CLI = { docsOnly: false, optimizer: true };
const OPT_DOCS = { docsOnly: true, optimizer: true };

test("shouldRun reads every condition form ci.yml uses", () => {
  const docsGuard = "steps.changes.outputs.docs_only != 'true'";
  assert.deepEqual(shouldRun(docsGuard, DOCS), { run: false, understood: true });
  assert.deepEqual(shouldRun(docsGuard, CODE), { run: true, understood: true });
  const optGuard =
    "steps.changes.outputs.optimizer == 'true' && steps.changes.outputs.docs_only != 'true'";
  assert.equal(shouldRun(optGuard, CODE).run, false);
  assert.equal(shouldRun(optGuard, CLI).run, true);
  // The case #590 hit: a Markdown-only change under optimizer/ sets both.
  assert.equal(shouldRun(optGuard, OPT_DOCS).run, false);
  assert.deepEqual(shouldRun("", DOCS), { run: true, understood: true });
  // A pull-request-only step runs locally, docs-only or not: every push
  // from a branch is headed for a pull request (barwise-i61).
  const prOnly = "github.event_name == 'pull_request'";
  assert.deepEqual(shouldRun(prOnly, DOCS), { run: true, understood: true });
  assert.deepEqual(shouldRun(`${prOnly} && ${docsGuard}`, DOCS), { run: false, understood: true });
  // A step that runs after an earlier one failed, docs-only or not.
  assert.deepEqual(shouldRun("${{ !cancelled() }}", DOCS), { run: true, understood: true });
  assert.deepEqual(shouldRun("${{ !cancelled() }}", CODE), { run: true, understood: true });
});

test("shouldRun runs a gate whose condition it cannot read, and says so", () => {
  for (
    const cond of [
      "github.event_name == 'push'",
      "steps.changes.outputs.docs_only != 'true' || failure()",
      "steps.changes.outputs.something_new == 'true'",
      "${{ steps.changes.outputs.docs_only != 'true' }}",
      // The bare form is a YAML tag the two readers read differently.
      "!cancelled()",
    ]
  ) {
    assert.deepEqual(shouldRun(cond, DOCS), { run: true, understood: false }, cond);
  }
});

test("ciSteps reads an if: written before its run: and one written after", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-steps-"));
  try {
    const wf = join(dir, "ci.yml");
    writeFileSync(
      wf,
      [
        "jobs:",
        "  ci:",
        "    steps:",
        "      - uses: actions/cache@v6",
        "        with:",
        "          restore-keys: |",
        "            - not-a-step",
        "      - name: before",
        "        if: steps.changes.outputs.optimizer == 'true'",
        "        run: npm run before",
        "      - run: npm run after",
        "        if: steps.changes.outputs.docs_only != 'true'",
        "      - run: npm run plain",
        "      - run: npm run tolerated",
        "        continue-on-error: true",
        "      - run: npm run maybe",
        "        continue-on-error: ${{ matrix.experimental }}",
        "      - run: npm ci",
        "",
      ].join("\n"),
    );
    assert.deepEqual(ciSteps(wf), [
      {
        args: "run before",
        condition: "steps.changes.outputs.optimizer == 'true'",
        continueOnError: false,
      },
      {
        args: "run after",
        condition: "steps.changes.outputs.docs_only != 'true'",
        continueOnError: false,
      },
      { args: "run plain", condition: "", continueOnError: false },
      // Tolerated by CI, so advisory to ci:local (barwise-4vj). An
      // expression may fail CI, so it stays a gate.
      { args: "run tolerated", condition: "", continueOnError: true },
      { args: "run maybe", condition: "", continueOnError: false },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ciStepOccurrences keeps each job's keys on its own steps, not the job before", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-steps-"));
  try {
    const wf = join(dir, "ci.yml");
    writeFileSync(
      wf,
      [
        "name: CI",
        "jobs:",
        "  first:",
        "    defaults:",
        "      run:",
        "        working-directory: barwise",
        "    steps:",
        "      - run: npm run a",
        "      - run: npm run b",
        "        working-directory: barwise/packages/core",
        "      - run: |",
        "          if: not-a-key",
        "          npm run c",
        "      - uses: actions/cache@v6",
        "        with:",
        "          continue-on-error: true",
        "  second:",
        "    if: github.event_name == 'pull_request'",
        "    continue-on-error: true",
        "    steps:",
        "      - run: npm run a",
        "        if: steps.changes.outputs.docs_only != 'true'",
        "      - run: npm run d",
        "        continue-on-error: ${{ matrix.experimental }}",
        "",
      ].join("\n"),
    );
    const at = (job, run) => ciStepOccurrences(wf).filter((s) => s.job === job && s.run === run);
    const all = ciStepOccurrences(wf);
    assert.equal(all.length, 6, JSON.stringify(all));
    // The first job's last step does not pick up the second job's keys.
    assert.deepEqual(all.find((s) => s.job === "first" && s.run === null), {
      job: "first",
      run: null,
      condition: "",
      continueOnError: false,
      workingDirectory: "barwise",
    });
    assert.equal(at("first", "npm run b")[0].workingDirectory, "barwise/packages/core");
    // A block is its text, newlines and all, so it matches no one-line
    // `npm run` gate, and nothing inside it is taken for a key.
    const block = all.find((s) => s.job === "first" && s.run?.includes("\n"));
    assert.equal(block.run, "if: not-a-key\nnpm run c");
    assert.equal(block.condition, "");
    // Job-level if: joins the step's; job-level continue-on-error wins.
    assert.deepEqual(at("second", "npm run a")[0], {
      job: "second",
      run: "npm run a",
      condition: "github.event_name == 'pull_request' && steps.changes.outputs.docs_only != 'true'",
      continueOnError: true,
      workingDirectory: null,
    });
    // The job says continue-on-error: true, which wins over the step's expression.
    assert.equal(at("second", "npm run d")[0].continueOnError, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ciStepOccurrences reads an expression continue-on-error as null", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-steps-"));
  try {
    const wf = join(dir, "ci.yml");
    writeFileSync(
      wf,
      "jobs:\n  ci:\n    steps:\n      - run: npm run x\n        continue-on-error: ${{ matrix.x }}\n"
        + "      - run: npm run y\n        continue-on-error: false\n",
    );
    assert.deepEqual(
      ciStepOccurrences(wf).map((s) => [s.run, s.continueOnError]),
      [["npm run x", null], ["npm run y", false]],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ciStepOccurrences reads job keys written after steps:, and a compact step list", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-steps-"));
  try {
    const wf = join(dir, "ci.yml");
    // Both are valid YAML, and a line scanner got each wrong: the job's
    // keys after its steps never reached them, and the compact list lost
    // every step's keys (review of the WS1 branch).
    writeFileSync(
      wf,
      [
        "jobs:",
        "  late:",
        "    steps:",
        "      - run: npm run check:x",
        "    continue-on-error: true",
        "    if: github.event_name == 'push'",
        "  compact:",
        "    steps:",
        "    - run: npm run check:z",
        "      if: steps.changes.outputs.docs_only != 'true'",
        "",
      ].join("\n"),
    );
    assert.deepEqual(ciStepOccurrences(wf), [
      {
        job: "late",
        run: "npm run check:x",
        condition: "github.event_name == 'push'",
        continueOnError: true,
        workingDirectory: null,
      },
      {
        job: "compact",
        run: "npm run check:z",
        condition: "steps.changes.outputs.docs_only != 'true'",
        continueOnError: false,
        workingDirectory: null,
      },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ciStepOccurrences reads workflow-level defaults and one spelling of a directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "barwise-steps-"));
  try {
    const wf = join(dir, "ci.yml");
    writeFileSync(
      wf,
      [
        "defaults:",
        "  run:",
        "    working-directory: ./barwise/",
        "jobs:",
        "  ci:",
        "    steps:",
        "      - run: npm run check:x",
        "      - run: npm run check:y",
        "        working-directory: barwise/packages/core",
        "",
      ].join("\n"),
    );
    assert.deepEqual(ciStepOccurrences(wf).map((s) => s.workingDirectory), [
      "barwise",
      "barwise/packages/core",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ciStepOccurrences and ciSteps read the real ci.yml the same way", () => {
  // Two readers of one file (ci-gates.mjs stays on builtins for ci:local's
  // copied fixtures), so they are held to one answer: the first occurrence
  // of each npm step, with its condition, in order.
  const derived = [];
  for (const s of ciStepOccurrences(WORKFLOW)) {
    const npm = /^npm (.+)$/.exec(s.run ?? "");
    if (!npm || npm[1] === "ci" || derived.some((d) => d.args === npm[1])) continue;
    derived.push({
      args: npm[1],
      condition: s.condition,
      continueOnError: s.continueOnError === true,
    });
  }
  assert.deepEqual(derived, ciSteps(WORKFLOW));
  // The real workflow has tolerated steps, so the agreement is not vacuous.
  assert.ok(derived.some((d) => d.continueOnError), "ci.yml has no continue-on-error step");
});

test("every condition on a gate in the real ci.yml is one shouldRun understands", () => {
  // The fail-open rule makes an unknown form safe, but it also makes it
  // invisible to anyone not reading the output. This is where it shows.
  for (const s of ciSteps()) {
    assert.equal(shouldRun(s.condition, DOCS).understood, true, `npm ${s.args}: ${s.condition}`);
  }
  // The before-run ordering is live in the real workflow, not only planted.
  const opt = ciSteps().find((s) => s.args === "run test:optimizer");
  assert.match(opt?.condition ?? "", /optimizer == 'true'/);
});

/** A throwaway repo holding just what `ci-local.mjs --list` reads. */
function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "barwise-cilocal-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  mkdirSync(join(dir, "barwise", "scripts", "lib"), { recursive: true });
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  for (
    const f of ["ci-local.mjs", ...ciLocalLibs(SCRIPTS).map((f) => `lib/${f}`)]
  ) {
    cpSync(join(SCRIPTS, f), join(dir, "barwise", "scripts", f));
  }
  cpSync(WORKFLOW, join(dir, ".github", "workflows", "ci.yml"));
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
  return { dir, git };
}

function list(dir) {
  const r = spawnSync(
    process.execPath,
    [join(dir, "barwise", "scripts", "ci-local.mjs"), "--list"],
    {
      cwd: dir,
      encoding: "utf8",
    },
  );
  assert.equal(r.status, 0, r.stderr);
  const m = /(\d+) run, (\d+) skipped\./.exec(r.stdout);
  assert.ok(m, r.stdout);
  return { run: Number(m[1]), skipped: Number(m[2]), out: r.stdout };
}

const steps = ciSteps();
const expected = (cls) => steps.filter((s) => shouldRun(s.condition, cls).run).length;

test("ci:local --list: a tracker-only change runs only what CI runs on a docs-only PR", () => {
  const { dir, git } = sandbox();
  try {
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    mkdirSync(join(dir, ".beads"));
    writeFileSync(join(dir, ".beads", "issues.jsonl"), "{}\n");
    const r = list(dir);
    assert.equal(r.run, expected(DOCS));
    assert.equal(r.run + r.skipped, steps.length);
    assert.ok(
      r.skipped > 0,
      "a docs-only change must skip something, or the classifier matched nothing",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ci:local --list: an uncommitted source edit is not docs-only", () => {
  const { dir, git } = sandbox();
  try {
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    writeFileSync(join(dir, "barwise", "x.ts"), "export {};\n");
    assert.equal(list(dir).run, expected(CODE));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ci:local --list: an untracked source file beside an untracked .beads/ file is not docs-only", () => {
  // Two untracked files, one docs-shaped and listed first. With `-z` after
  // `--` git read it as a pathspec and returned one newline-joined string,
  // which `^\.beads\/` matched -- so the .ts beside it vanished (PR #602).
  const { dir, git } = sandbox();
  try {
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    mkdirSync(join(dir, ".beads"));
    writeFileSync(join(dir, ".beads", "a.jsonl"), "{}\n");
    writeFileSync(join(dir, "x.ts"), "export {};\n");
    assert.equal(list(dir).run, expected(CODE));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ci:local --list: a CLI change runs every gate", () => {
  const { dir, git } = sandbox();
  try {
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    mkdirSync(join(dir, "barwise", "packages", "cli"), { recursive: true });
    writeFileSync(join(dir, "barwise", "packages", "cli", "x.ts"), "export {};\n");
    assert.equal(list(dir).run, steps.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ci:local names the gates it skipped even when a gate it ran failed", () => {
  // The skip list was printed only on the success path, so the run most
  // worth reading -- a red one -- did not say what it had not checked
  // (Copilot, PR #602). A real run, not --list: the failure path is the
  // thing under test.
  const dir = mkdtempSync(join(tmpdir(), "barwise-cilocal-fail-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    mkdirSync(join(dir, "barwise", "scripts", "lib"), { recursive: true });
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    for (
      const f of ["ci-local.mjs", ...ciLocalLibs(SCRIPTS).map((f) => `lib/${f}`)]
    ) {
      cpSync(join(SCRIPTS, f), join(dir, "barwise", "scripts", f));
    }
    writeFileSync(
      join(dir, ".github", "workflows", "ci.yml"),
      [
        "jobs:",
        "  ci:",
        "    steps:",
        "      - run: npm run boom",
        "      - run: npm run heavy",
        "        if: steps.changes.outputs.docs_only != 'true'",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "barwise", "package.json"),
      JSON.stringify({
        name: "fake",
        private: true,
        scripts: { boom: 'node -e "process.exitCode = 1"', heavy: 'node -e ""' },
      }),
    );
    git("init", "-q", "-b", "main");
    git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    mkdirSync(join(dir, ".beads"));
    writeFileSync(join(dir, ".beads", "issues.jsonl"), "{}\n");

    const r = spawnSync(process.execPath, [join(dir, "barwise", "scripts", "ci-local.mjs")], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /1 of 1 gates failed/);
    assert.match(r.stderr, /1 skipped for this change/);
    assert.match(r.stderr, /npm run heavy/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ci:local reports a step CI tolerates without failing on it (barwise-4vj)", () => {
  // ci.yml runs filesize and dup with continue-on-error: true. ci:local ran
  // every step as a gate, so a jscpd duplicate CI passed blocked a push.
  const dir = mkdtempSync(join(tmpdir(), "barwise-cilocal-advisory-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    mkdirSync(join(dir, "barwise", "scripts", "lib"), { recursive: true });
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    for (
      const f of ["ci-local.mjs", ...ciLocalLibs(SCRIPTS).map((f) => `lib/${f}`)]
    ) {
      cpSync(join(SCRIPTS, f), join(dir, "barwise", "scripts", f));
    }
    const workflow = (failing) =>
      writeFileSync(
        join(dir, ".github", "workflows", "ci.yml"),
        [
          "jobs:",
          "  ci:",
          "    steps:",
          "      - run: npm run soft",
          "        continue-on-error: true",
          `      - run: npm run ${failing ? "boom" : "fine"}`,
          "",
        ].join("\n"),
      );
    workflow(false);
    writeFileSync(
      join(dir, "barwise", "package.json"),
      JSON.stringify({
        name: "fake",
        private: true,
        scripts: {
          soft: 'node -e "process.exitCode = 1"',
          boom: 'node -e "process.exitCode = 1"',
          fine: 'node -e ""',
        },
      }),
    );
    git("init", "-q", "-b", "main");
    git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    const run = (...args) =>
      spawnSync(process.execPath, [join(dir, "barwise", "scripts", "ci-local.mjs"), ...args], {
        cwd: dir,
        encoding: "utf8",
      });

    const listed = run("--list");
    assert.match(listed.stdout, /npm run soft {3}\(advisory: CI continues on failure\)/);

    const r = run();
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /run soft\s+ADVISORY/);
    assert.match(r.stdout, /All 1 blocking gates passed\./);
    assert.match(r.stdout, /1 advisory step\(s\) failed[^\n]*\n {2}npm run soft {3}log: /);

    // A blocking failure still fails, and names the advisory one too.
    workflow(true);
    const red = run();
    assert.equal(red.status, 1, `${red.stdout}${red.stderr}`);
    assert.match(red.stderr, /1 of 2 gates failed/);
    assert.match(red.stderr, /1 advisory step\(s\) failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ci:local --list: with no origin/main it runs every gate and says why", () => {
  const { dir } = sandbox();
  try {
    mkdirSync(join(dir, ".beads"));
    writeFileSync(join(dir, ".beads", "issues.jsonl"), "{}\n");
    const r = list(dir);
    assert.equal(r.run, steps.length);
    assert.match(r.out, /Running every gate \(no merge-base with origin\/main\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
