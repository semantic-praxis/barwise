#!/usr/bin/env node
/**
 * Prove a test fails on the defect it claims to catch.
 *
 * Plant one textual mutation in one file, run a command, restore the
 * file, and report whether the command noticed. Exit 0 means the
 * mutation was CAUGHT -- the assertion about the suite, not a re-run of
 * it, which is why the code inverts (docs/specs/mutation-verification-
 * helper.spec.md, "Should the exit code invert?").
 *
 * WHY THIS EXISTS. Six times a verification came back green for a
 * reason unrelated to what it verified (barwise-906), and every one was
 * a hand-rolled backup/mutate/run/restore where the correct instrument
 * and a blind one look identical at the call site:
 *
 *   1. The mutation never applied. A `sed -i` whose anchor no longer
 *      matched -- dprint reflowed the line -- left the file untouched
 *      and printed `4 passed`, which is byte-identical to the reading
 *      you get when the mutation DID apply and the test was too weak.
 *      Hence: the anchor count is asserted, and a no-op replacement is
 *      refused.
 *   2. The mutation applied where the check does not look. An untracked
 *      NUL probe against a gate that enumerates `git ls-files`.
 *      Hence: the target resolves from REPO_ROOT, and the reading is
 *      the command's own status rather than the operator's belief about
 *      where it looked.
 *   3. The restore was verified by an instrument that cannot fail.
 *      `git diff --stat` prints nothing for an untracked file whether
 *      it is pristine or corrupt, and prints a nonzero count for a
 *      tracked file carrying unrelated uncommitted work in BOTH states.
 *      Hence: SHA-256 of the bytes, which knows nothing about git.
 *   4. The status was read through a pipe. `echo | sh hook | tail` puts
 *      echo in PIPESTATUS[0]. Hence: spawnSync with no shell.
 *
 * Usage:
 *   node scripts/mutate.mjs --file <path> --old <text> --new <text>
 *                           [--count N] [--occurrence N] [--expect-exit N]
 *                           [--backup-dir <path>] [--parse-check on|off]
 *                           [--pre <shell command>]
 *                           -- <command> [args...]
 *
 * --count N asserts the anchor occurs exactly N times, and replaces all of
 * them. --occurrence N replaces only the Nth (from 1); the total is still
 * asserted against --count, so a file that gained or lost an identical line
 * -- which moves every later index -- is refused rather than mutated at the
 * wrong place. It exists because every multi-line `refuse(` call opens with
 * the same line, so most refusal sites have no unique anchor (barwise-1049,
 * docs/specs/script-refusal-sweep.spec.md).
 *
 * --pre runs a step that must SUCCEED before the command, such as a build
 * the test reads (`cd packages/learn && npx tsc`). Put in the command, a
 * build that fails on the mutated source exits non-zero and reads CAUGHT,
 * byte-identical to the test catching the defect (barwise-gtr). As --pre,
 * its failure with the mutation applied is a refusal (2): the mutation
 * never reached the test, so there is no reading. It runs through `sh -c`
 * in the caller's cwd, so its status is the shell's: a pipe inside it
 * reports its last stage, as a pipe anywhere does. It runs once more after
 * the restore, so the build output does not keep the mutation, and a
 * failure then is a refusal too.
 *
 * --expect-exit N makes CAUGHT mean the command exited exactly N with the
 * mutation applied. Without it any non-zero exit is a catch, which is
 * wrong for a gate under the refusal contract: exit 2 means the gate
 * could not answer, so it did not see the violation, and a probe that
 * reads 2 as caught would vouch for a gate that never went red
 * (docs/specs/enforceable-adr-practice.spec.md, WS5). Under it, an exit 2
 * the caller did not ask for is a refusal (2): the command could not
 * answer, so there is no reading either way. Another non-zero exit is
 * UNCAUGHT (1), naming both codes: the command failed, but not the way
 * asked for.
 *
 * --file resolves against the REPO ROOT, because a gate's coverage must
 * not depend on the cwd it was invoked from. The COMMAND runs in the
 * caller's cwd, because that is where `npx vitest run tests/...` means
 * what the caller typed.
 *
 * Exit codes:
 *   0  caught   -- the command failed with the mutation applied (with
 *                  --expect-exit N: exited exactly N)
 *   1  uncaught -- the command passed with the mutation applied (with
 *                  --expect-exit N: or failed with a code other than N
 *                  and 2)
 *   2  refused  -- anchor absent or ambiguous, mutation is a no-op, the
 *                  restore did not verify, the command was KILLED by a
 *                  signal rather than exiting (a killed run reports on
 *                  nothing, so it is neither of the other two), or the
 *                  command ALREADY FAILS unmutated (CAUGHT is read from
 *                  the exit status, so a red command reports CAUGHT for
 *                  every mutation -- barwise-1019), or, with
 *                  --expect-exit N other than 2, the command exited 2,
 *                  or the mutated file no longer PARSES where the original
 *                  did: the command then fails on the syntax error before
 *                  any test runs, which reads as CAUGHT whatever the tests
 *                  check (barwise-iyi). The kinds read, and what counts as
 *                  syntax, are in scripts/lib/parse-errors.mjs; the check
 *                  needs barwise's node_modules (typescript, yaml), and
 *                  --parse-check off skips it for a probe whose point is a
 *                  syntax error,
 *                  or the --pre step failed (before the mutation, with
 *                  it, or after the restore)
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { parseErrors } from "./lib/parse-errors.mjs";
import { REPO_ROOT } from "./lib/tracked.mjs";

const REFUSED = 2;

function refuse(message) {
  process.stderr.write(`mutate: ${message}\n`);
  process.exit(REFUSED);
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const FLAGS = [
  "file",
  "old",
  "new",
  "count",
  "occurrence",
  "expect-exit",
  "backup-dir",
  "parse-check",
  "pre",
];

/**
 * Split argv at the first bare `--`. Everything after it is the command,
 * verbatim -- no shell, so a quoted argument stays one argument.
 */

function parseArgs(argv) {
  const flags = {};
  let command = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      command = argv.slice(i + 1);
      break;
    }
    if (!arg.startsWith("--")) refuse(`unexpected positional argument "${arg}"`);
    const name = arg.slice(2);
    // An unknown flag used to be read and ignored, so a misspelt
    // `--occurence 2` with `--count 3` replaced all three anchors and
    // reported on a mutation nobody asked for.
    if (!FLAGS.includes(name)) refuse(`unknown option --${name}`);
    const value = argv[i + 1];
    if (value === undefined || value === "--") refuse(`--${name} needs a value`);
    // Same hazard as an unknown option: a sweep template that leaves an
    // earlier `--occurrence` in place would report on the wrong site.
    if (Object.hasOwn(flags, name)) refuse(`--${name} given twice`);
    flags[name] = value;
    i++;
  }
  return { flags, command };
}

const { flags, command } = parseArgs(process.argv.slice(2));

for (const required of ["file", "old", "new"]) {
  if (flags[required] === undefined) refuse(`--${required} is required`);
}
if (!command || command.length === 0) {
  refuse("a command is required, after a bare `--`");
}

const expected = flags.count === undefined ? 1 : Number(flags.count);
if (flags.count !== undefined && !(/^\d+$/.test(flags.count) && expected >= 1)) {
  refuse(`--count must be a positive integer, got "${flags.count}"`);
}

const occurrenceRaw = flags.occurrence;
const occurrence = occurrenceRaw === undefined ? null : Number(occurrenceRaw);
if (occurrenceRaw !== undefined && !(/^\d+$/.test(occurrenceRaw) && occurrence >= 1)) {
  refuse(`--occurrence must be a positive integer, got "${occurrenceRaw}"`);
}
if (occurrence !== null && occurrence > expected) {
  refuse(
    flags.count === undefined
      ? `--occurrence ${occurrence} needs --count to state how many times the anchor occurs`
      : `--occurrence ${occurrence} is beyond --count ${expected}`,
  );
}

const expectRaw = flags["expect-exit"];
const expectExit = expectRaw === undefined || !/^\d+$/.test(expectRaw) ? null : Number(expectRaw);
if (expectRaw !== undefined && (expectExit === null || expectExit < 1 || expectExit > 255)) {
  refuse(`--expect-exit must be an exit code from 1 to 255, got "${flags["expect-exit"]}"`);
}

const parseCheckRaw = flags["parse-check"] ?? "on";
if (parseCheckRaw !== "on" && parseCheckRaw !== "off") {
  refuse(`--parse-check must be on or off, got "${parseCheckRaw}"`);
}
const parseCheck = parseCheckRaw === "on";

const pre = flags.pre;
if (pre !== undefined && pre.trim() === "") refuse("--pre needs a command");

/**
 * Run the --pre step, if there is one. Returns why it did not succeed, or
 * undefined. Output goes to the caller, as the command's does.
 */
function runPre() {
  if (pre === undefined) return undefined;
  const run = spawnSync("sh", ["-c", pre], { cwd: process.cwd(), stdio: "inherit" });
  if (run.error) return `could not run --pre: ${run.error.message}`;
  if (run.signal) return `--pre was killed by ${run.signal} rather than exiting`;
  if (run.status !== 0) return `--pre failed (exit ${run.status})`;
  return undefined;
}

const target = isAbsolute(flags.file) ? flags.file : resolve(REPO_ROOT, flags.file);
if (!existsSync(target)) {
  refuse(`no such file: ${target}\n  (paths resolve against the repo root, not the cwd)`);
}

// An empty anchor splits the file into characters, so --occurrence would
// insert --new at a character offset rather than replace anything.
if (flags.old === "") refuse("--old is empty; there is nothing to replace");

const original = readFileSync(target, "utf8");
const originalHash = sha256(original);

// Counted before anything is written. A mutation that silently fails to
// apply is the failure mode this whole script exists for: it produces a
// PASSING run indistinguishable from a test that missed the defect.
const occurrences = original.split(flags.old).length - 1;
if (occurrences !== expected) {
  refuse(
    `anchor occurs ${occurrences} time(s) in ${flags.file}, expected ${expected}.\n`
      + `  Nothing was written. Re-read the file: a formatter may have reflowed\n`
      + `  the line since the anchor was written.`,
  );
}

if (flags.new === flags.old) {
  refuse("--new is identical to --old; a no-op mutation proves nothing");
}

// Which site was mutated, for the report: with --occurrence the anchor
// text is the same for every index, so it alone does not say.
const site = occurrence === null ? "" : ` (occurrence ${occurrence} of ${expected})`;
const parts = original.split(flags.old);
const mutated = occurrence === null
  ? parts.join(flags.new)
  : parts.slice(0, occurrence).join(flags.old) + flags.new
    + parts.slice(occurrence).join(flags.old);
if (mutated === original) {
  refuse("the replacement leaves the file byte-identical; nothing to run");
}

// A mutant that does not parse fails the command before any test reads it,
// with the exit 1 a failing assertion gives, so CAUGHT would be a false kill
// (barwise-iyi). Only a file that parses unmutated is judged: one the parser
// already objects to cannot say which errors the mutation added, since the
// messages carry positions. `--parse-check off` skips the check, for a
// probe whose point is a syntax error: a test that a reader reports one.
let parse = [];
if (parseCheck) {
  try {
    const originalErrors = parseErrors(target, original);
    if (originalErrors !== null && originalErrors.length === 0) {
      parse = parseErrors(target, mutated);
    }
  } catch (err) {
    const missing = err?.code === "MODULE_NOT_FOUND";
    refuse(
      `could not check that the mutated ${flags.file} still parses: ${
        err instanceof Error ? err.message : String(err)
      }\n`
        + (missing
          ? `  The parsers come from barwise's node_modules, which is missing here: run\n`
            + `  npm ci in barwise/, or pass --parse-check off to take the reading without it.\n`
          : `  The parser itself failed on this input; --parse-check off takes the reading\n`
            + `  without the check.\n`)
        + `  Nothing was written.`,
    );
  }
}
if (parse.length > 0) {
  refuse(
    `the mutation leaves ${flags.file} unparsable:\n`
      + parse.slice(0, 3).map((m) => `    ${m}\n`).join("")
      + `  The command would fail on the syntax before any test ran, which reads\n`
      + `  as CAUGHT whatever the tests check. Choose a mutation that still parses,\n`
      + `  or pass --parse-check off when the syntax error is the point.\n`
      + `  Nothing was written.`,
  );
}

const backupDir = flags["backup-dir"]
  ? resolve(flags["backup-dir"])
  : join(REPO_ROOT, ".mutate-backups");
mkdirSync(backupDir, { recursive: true });
const backup = join(backupDir, `${basename(target)}.${Date.now()}.bak`);
writeFileSync(backup, original, "utf8");

const mutatedHash = sha256(mutated);

/**
 * Restore and verify, in two steps that catch two different failures.
 *
 * FIRST, before writing anything, check that the file still holds
 * exactly what this script put there. If it does not, the command under
 * test wrote to its own input, and the reading is about a file state
 * neither the operator nor this script chose -- so the run is refused
 * even if the command "failed", because a failure for an unknown reason
 * is not evidence. Writing the original back first would erase that
 * evidence: the post-write hash then always matches, and the check can
 * only ever pass. That was this function's first form, and the test
 * below caught it.
 *
 * SECOND, restore and hash the bytes on disk. This is the check
 * barwise-906's acceptance criteria name, and it is by CONTENT rather
 * than through git because `git diff --stat` cannot report failure for
 * an untracked file, and reports a nonzero count in both states for a
 * tracked file carrying unrelated uncommitted work.
 *
 * NO TEST DRIVES THE `after !== originalHash` BRANCH, and that is a
 * statement about the filesystem rather than an oversight. On a local
 * POSIX filesystem, reading back the path just written returns what was
 * written, so reaching it needs something outside this process: a
 * writer the command left running that lands between the write and the
 * read, or a mount that transforms content on the way through. Neither
 * is drivable from a unit test without a race, and a racing test is
 * worse than none. What CAN be driven, and is, are the two failures on
 * either side of it -- the tampered check below, and the exception path
 * above. Disabling this branch leaves the whole script suite green
 * (barwise-998, finding 2); the branch stays because the class it names
 * is real, not because a test says so.
 *
 * A failure keeps the backup and names it. That is the one moment the
 * operator needs a path they can actually reach, which is why the
 * default backup directory is in the repo and not a temp dir the
 * container takes with it.
 */
function restoreOrDie() {
  let before, after;
  try {
    before = sha256(readFileSync(target, "utf8"));
    writeFileSync(target, original, "utf8");
    after = sha256(readFileSync(target, "utf8"));
  } catch (err) {
    // Anything thrown here used to propagate, and Node exits 1 on an
    // uncaught throw -- which is this script's UNCAUGHT code. A command
    // that replaced the target with a directory therefore printed a
    // stack trace and reported, in the one number a caller reads, that
    // the test suite had failed to notice the mutation (barwise-998).
    // The tree is left as it is and the backup named, because that is
    // the state an operator has to repair by hand.
    process.stderr.write(
      `mutate: RESTORE FAILED for ${flags.file}\n`
        + `  ${err instanceof Error ? err.message : String(err)}\n`
        + `  The file on disk may still hold the mutation. The original\n`
        + `  content is at ${backup}.\n`,
    );
    process.exit(REFUSED);
  }
  const tampered = before !== mutatedHash;

  if (after !== originalHash) {
    process.stderr.write(
      `mutate: RESTORE FAILED for ${flags.file}\n`
        + `  expected sha256 ${originalHash}\n`
        + `  actual   sha256 ${after}\n`
        + `  original content kept at ${backup}\n`,
    );
    process.exit(REFUSED);
  }

  if (tampered) {
    process.stderr.write(
      `mutate: RESTORE FAILED for ${flags.file}\n`
        + `  the command wrote to the file under test while it ran.\n`
        + `  expected the mutated sha256 ${mutatedHash}\n`
        + `  found                       ${before}\n`
        + `  The original has been restored and verified, and is also at\n`
        + `  ${backup}. The run proves nothing: whatever the command\n`
        + `  reported, it was not about the mutation this script planted.\n`,
    );
    process.exit(REFUSED);
  }

  rmSync(backup, { force: true });
}

// A ctrl-c must not leave a mutated tree behind. The `finally` below is
// what actually guarantees that, because `spawnSync` blocks this process
// and a queued signal handler cannot run until it returns -- by which
// time the `finally` has already restored. These handlers cover the
// narrow window before the child starts, and are a backstop rather than
// the mechanism (barwise-998).
let finished = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!finished) {
      finished = true;
      restoreOrDie();
    }
    process.exit(REFUSED);
  });
}

// The command must fail BECAUSE of the mutation, and CAUGHT is decided from
// its exit status alone -- so a command that already fails unmutated reports
// CAUGHT for every mutation, including ones nothing catches. Not hypothetical:
// `gates-contract.test.mjs` exited 1 in any container without shellcheck or gitleaks,
// and five readings in PR #505 were recorded as CAUGHT on a suite that was
// already red. `mutate ... && echo verified` printed verified each time.
// barwise-906's class again, in the tool built to close it (barwise-1019).
//
// So the baseline run is unconditional. It costs a second execution of the
// command, which is the same bargain every other refusal here makes: a reading
// you did not earn is worth less than no reading.
const preBefore = runPre();
if (preBefore !== undefined) {
  process.stderr.write(
    `mutate: ${preBefore} WITHOUT the mutation.\n`
      + `  A step that fails on the original says nothing about the mutation.\n`
      + `  Nothing was mutated.\n`,
  );
  process.exit(REFUSED);
}
const before = spawnSync(command[0], command.slice(1), {
  cwd: process.cwd(),
  stdio: "inherit",
  encoding: "utf8",
});
if (before.error) {
  process.stderr.write(
    `mutate: could not run the command: ${before.error.message}\n`
      + `  Nothing was mutated.\n`,
  );
  process.exit(REFUSED);
}
if (before.signal) {
  process.stderr.write(
    `mutate: the baseline run was killed by ${before.signal} rather than exiting.\n`
      + `  Nothing was mutated.\n`,
  );
  process.exit(REFUSED);
}
if (before.status !== 0) {
  process.stderr.write(
    `mutate: the command already fails (exit ${before.status}) WITHOUT the mutation.\n`
      + `  Every mutation would then report CAUGHT, whether or not anything catches\n`
      + `  it, so this is not a reading. Fix the command or the tree first.\n`
      + `  Nothing was mutated.\n`,
  );
  process.exit(REFUSED);
}

let status;
let refusal;
try {
  writeFileSync(target, mutated, "utf8");
  // A build that cannot compile the mutation never runs the test, so its
  // failure is not the test noticing anything (barwise-gtr).
  const preFailed = runPre();
  // No shell, so the status is this process's own and not a pipeline's.
  const run = preFailed === undefined
    ? spawnSync(command[0], command.slice(1), {
      cwd: process.cwd(),
      stdio: "inherit",
      encoding: "utf8",
    })
    : undefined;
  if (run === undefined) {
    refusal = `${preFailed} with the mutation applied, so the command never ran.\n`
      + `  The mutation did not reach the test: this is neither CAUGHT nor UNCAUGHT.\n`
      + `  A build that rejects the mutated source is not a test that catches it.`;
  } else if (run.error) {
    refusal = `could not run the command: ${run.error.message}`;
  } else if (run.signal) {
    // A killed child is the third answer, not a failure. This line used
    // to read `run.status === null ? 1`, which sent a ctrl-c or a
    // harness timeout down the CAUGHT branch: `mutate ... && echo
    // verified` printed verified for a run that verified nothing, and
    // the exit code it named -- "exit 1" -- was one the command never
    // returned. barwise-906's own class, inside the tool built to close
    // it (barwise-998, finding 1).
    refusal = `the command was killed by ${run.signal} rather than exiting.\n`
      + `  A killed run is not a reading: the command never reported on the\n`
      + `  mutation, so this is neither CAUGHT nor UNCAUGHT.`;
  } else {
    status = run.status;
  }
} finally {
  if (!finished) {
    finished = true;
    restoreOrDie();
  }
}

// Rebuilt from the restored source, so nothing built from the mutation is
// left for the next command to read.
const preAfter = runPre();
if (preAfter !== undefined) {
  process.stderr.write(
    `mutate: ${preAfter} after the restore. The file under test is restored,\n`
      + `  but what --pre builds may still hold the mutation. Run it by hand.\n`,
  );
  process.exit(REFUSED);
}

if (refusal !== undefined) {
  process.stderr.write(`mutate: ${refusal}\n`);
  process.exit(REFUSED);
}

if (status === 2 && expectExit !== null && expectExit !== 2) {
  // Under the refusal contract exit 2 is "could not answer": the command
  // did not see the mutation, so this is no reading, not a miss.
  process.stderr.write(
    `mutate: the command exited 2 (could not answer) with the mutation applied,\n`
      + `  not the expected ${expectExit}. That is no reading: it neither caught nor\n`
      + `  missed the mutation. Fix whatever it could not read, then run again.\n`,
  );
  process.exit(REFUSED);
}

if (status !== 0 && expectExit !== null && status !== expectExit) {
  process.stdout.write(
    `mutate: UNCAUGHT -- the command failed with exit ${status}, not the expected ${expectExit}.\n`
      + `  ${flags.file}: "${flags.old}" -> "${flags.new}"${site}\n`
      + `  It failed, but not the way asked for, so this is not the catch.\n`,
  );
  process.exit(1);
}

if (status !== 0) {
  process.stdout.write(
    `mutate: CAUGHT -- the command failed (exit ${status}) with the mutation applied${site}.\n`,
  );
  process.exit(0);
}

process.stdout.write(
  `mutate: UNCAUGHT -- the command PASSED with the mutation applied.\n`
    + `  ${flags.file}: "${flags.old}" -> "${flags.new}"${site}\n`
    + `  Nothing in that command distinguishes the mutated file from the original.\n`,
);
process.exit(1);
