#!/usr/bin/env node
/**
 * What kind of change is this: the one owner of CI's change classes.
 *
 * Two predicates decide which gates a change runs, and both `ci.yml`'s
 * detect step and `ci-local.mjs` need them. They lived as four lines of
 * shell inside the workflow, so the local runner could not see them and
 * ran every gate on every change: a tracker-only edit cost three minutes
 * locally against 37 seconds in CI, and a docs-only diff that skipped the
 * build in CI still ran the optimizer suite there while passing locally,
 * because locally the build had run (barwise-954). One module, imported by
 * one and executed by the other, makes that disagreement impossible rather
 * than checked (`docs/specs/ci-local-condition-parity.spec.md`).
 *
 * `ci.yml` runs this BEFORE `setup-node` and `npm ci`, on whatever Node the
 * runner ships with. So it imports node: builtins only -- never a package,
 * never a workspace module. That constraint is the reason it is a file of
 * its own rather than a function in `ci-gates.mjs`.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A change made only of these files skips build, test and lint in CI. */
const DOCS_ONLY = /\.md$|^\.beads\//;

/**
 * Markdown that some gate or test reads, so it is not docs-only: a change
 * made only of these files must still run what reads them. Each entry says
 * which reader it is for.
 */
const GATE_INPUT = new RegExp(
  [
    // Markdown a package test reads: the guides and reference pages the docs
    // tests check commands and tools against, the tutorial the learn drift
    // test renders, the eval transcripts promptlab embeds and the llm
    // transcript fixture. Docs-only would skip each test on the one change it
    // guards (barwise-esc). ci-conditions.test.mjs finds the tracked Markdown
    // paths a package test names in a quoted literal and fails while one is
    // docs-only; a path built at run time or read by directory is listed
    // there by hand.
    /^(?:README|GETTING_STARTED)\.md$/.source,
    /^barwise\/docs\/(?:getting-started\/|tutorial\/|(?:CLI|MCP|ORM_PROJECT_GUIDE|IMPORT_EXPORT)\.md$)/
      .source,
    /^barwise\/examples\/README\.md$/.source,
    /^barwise\/packages\/vscode\/README\.md$/.source,
    /^barwise\/packages\/promptlab\/evals\//.source,
    /^barwise\/packages\/llm\/tests\/fixtures\//.source,
    // Markdown a script test copies into its fixture repository: the graph
    // and capability matrix in CLAUDE.md, ARCHITECTURE.md and each package's
    // CLAUDE.md (gates-helpers.mjs, check-capability-matrix.test.mjs), and
    // REVIEW.md's lane table (review-workflows.test.mjs). test:scripts is
    // skipped on docs-only (barwise-esc).
    /^(?:CLAUDE|REVIEW)\.md$/.source,
    /^barwise\/docs\/ARCHITECTURE\.md$/.source,
    /^barwise\/packages\/[^/]+\/CLAUDE\.md$/.source,
    // An ADR's `Enforced-by:` header names the tests that pin its decisions,
    // and `check:adr-tests` can only answer after the tests have run
    // (docs/specs/executable-adrs.spec.md, WS2). ADRs change rarely, so a full
    // CI run for one costs little.
    /^barwise\/docs\/adr\/(?!(?:.*\/)?README\.md$)/.source,
    // The vendored Ossie schema's README names the upstream commit, and a
    // formats test holds it to `schemas/ossie/pin.json`; docs-only would
    // skip that test on a README-only change (adr-batch9-enforcers WS3).
    /^barwise\/packages\/formats\/schemas\/ossie\/README\.md$/.source,
    // The coverage inventory is a gate input of check:eval-coverage, which
    // needs the build (it imports core and learn); docs-only would skip
    // both on an inventory-only change (adr-batch9-enforcers WS5).
    /^barwise\/docs\/specs\/constraint-extraction-coverage\.spec\.md$/.source,
  ].join("|"),
);

/**
 * The optimizer lane runs when it is touched, or when the CLI it shells out
 * to is: its metric tests call the real `barwise prompt score`, so a CLI
 * change can break them without touching a Python file.
 */
const OPTIMIZER = /^barwise\/optimizer\/|^barwise\/packages\/cli\//;

/**
 * Classify a list of repo-root-relative paths.
 *
 * An EMPTY list is not docs-only. The shell this replaced guarded with
 * `[ -n "$changed" ]`, and the reason holds: a diff that came back empty is
 * as likely to be a diff that failed to see anything as a change with no
 * files, and "not docs-only" is the answer that runs the gates.
 */
export function classify(paths) {
  return {
    docsOnly: paths.length > 0 && paths.every((p) => DOCS_ONLY.test(p) && !GATE_INPUT.test(p)),
    optimizer: paths.some((p) => OPTIMIZER.test(p)),
  };
}

/**
 * NUL-separated so a path git would quote reaches the regexes as itself.
 *
 * `-z` goes straight after the subcommand, never at the end: once an
 * argument list contains `--`, git reads everything after it as a pathspec,
 * so a trailing `-z` became a path to match and the output fell back to
 * newlines. Two untracked files then arrived as ONE string, and one that
 * began `.beads/` classified an untracked `.ts` beside it as docs-only --
 * the direction that skips gates CI runs (Copilot, PR #602).
 */
function gitPaths([subcommand, ...rest], cwd) {
  const out = execFileSync("git", [subcommand, "-z", ...rest], { cwd, encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

/**
 * The files `base..HEAD` changes, as CI computes them: `git diff --name-only
 * <base> HEAD`, repo-root-relative whatever the cwd. Throws if git cannot
 * answer; a caller that cannot classify must not guess.
 */
export function committedPaths(base, cwd = process.cwd()) {
  return gitPaths(["diff", "--name-only", base, "HEAD"], cwd);
}

/**
 * The files a local run must also count: uncommitted edits, staged or not,
 * and untracked files git does not ignore. `ci:local` runs before a commit
 * as often as before a push, and a source edit that is not yet committed
 * must not be classified as docs-only.
 *
 * The `:/` pathspec is load-bearing. `ls-files --others` lists only the
 * subtree of its cwd, and `ci-local.mjs` runs from `barwise/`: without it an
 * untracked file at the repo root or under `.github/` went unseen, which
 * is the direction that can skip a gate CI will run.
 */
export function uncommittedPaths(cwd = process.cwd()) {
  return [
    ...gitPaths(["diff", "--name-only", "HEAD"], cwd),
    ...gitPaths(["ls-files", "--others", "--exclude-standard", "--full-name", "--", ":/"], cwd),
  ];
}

/**
 * Files in the working tree that differ from `sha`: tracked files whose
 * content differs from that commit (`git diff <sha>` compares the working
 * tree, staged or not, with the commit), plus untracked files git does not
 * ignore. Repo-root-relative whatever the cwd.
 *
 * The question a push asks is "what is here that the pushed commit does not
 * hold", and `uncommittedPaths` cannot answer it: it compares with `HEAD`,
 * and a pushed ref need not be the one checked out
 * (docs/specs/pushed-tree-verification.spec.md, workstream 3).
 */
export function pathsDifferingFrom(sha, cwd = process.cwd()) {
  return [
    ...gitPaths(["diff", "--name-only", sha, "--", ":/"], cwd),
    ...gitPaths(["ls-files", "--others", "--exclude-standard", "--full-name", "--", ":/"], cwd),
  ];
}

/**
 * `node scripts/lib/changed-class.mjs <base>` -- the detect step's entry.
 *
 * stdout carries only `key=value` lines, because the step appends it to
 * `$GITHUB_OUTPUT`; the file list and the verdict go to stderr so the log
 * shows what was classified.
 */
function main(argv) {
  const base = argv[0];
  if (!base) {
    console.error("usage: changed-class.mjs <base-sha>");
    process.exit(2);
  }
  const paths = committedPaths(base);
  const c = classify(paths);
  console.error("Changed files:");
  for (const p of paths) console.error(`  ${p}`);
  if (c.docsOnly) {
    console.error("Docs/tracker-only change -- skipping build, test, and lint steps.");
  }
  console.log(`docs_only=${c.docsOnly}`);
  console.log(`optimizer=${c.optimizer}`);
}

const invoked = process.argv[1] && realpathSync(process.argv[1]);
if (invoked === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2));
}
