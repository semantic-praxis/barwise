/**
 * The pre-push run checks the commit being pushed, not the working tree
 * (docs/specs/pushed-tree-verification.spec.md, workstream 3).
 *
 * The defect, pinned as a pair: a scratch checkout whose committed gate
 * passes only while an untracked build output exists. Plain `ci-local`
 * reads the working tree and passes; `ci-local --commit HEAD` reads a fresh
 * worktree of the commit, the way CI does, and fails. That is PR #641's
 * 7dd1081d in miniature -- a script test that loaded `dist`, passed here and
 * failed in CI.
 *
 * Every case runs in a throwaway repository, never this one: `test:scripts`
 * is itself a gate inside `ci:local`, so touching this checkout's lock or
 * worktrees would interfere with the run executing these tests.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ciLocalLibs } from "./ci-local-files.mjs";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = resolve(SCRIPTS, "..", ".husky", "pre-push");

/**
 * A git checkout shaped like this one, whose single CI gate passes only when
 * `barwise/dist/marker` exists. The marker is never committed.
 */
function commitRepo({ deps } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "barwise-pushed-"));
  const root = join(dir, "barwise");
  mkdirSync(join(root, "scripts", "lib"), { recursive: true });
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  writeFileSync(
    join(dir, ".github", "workflows", "ci.yml"),
    "jobs:\n  build:\n    steps:\n      - run: npm run probe\n",
  );
  const pkg = {
    name: "fake",
    version: "0.0.0",
    private: true,
    scripts: { probe: "node scripts/probe.mjs" },
    ...(deps ? { dependencies: deps } : {}),
  };
  writeFileSync(join(root, "package.json"), JSON.stringify(pkg));
  // An empty lockfile: npm ci then needs no network. With `deps`, the lock
  // disagrees with package.json and npm ci refuses -- the install failure.
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      name: "fake",
      version: "0.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name: "fake", version: "0.0.0" } },
    }),
  );
  writeFileSync(
    join(root, "scripts", "probe.mjs"),
    'import { existsSync } from "node:fs";\n'
      + 'process.exitCode = existsSync("dist/marker") ? 0 : 1;\n',
  );
  writeFileSync(join(root, "scripts", "ci-local.mjs"), readFileSync(join(SCRIPTS, "ci-local.mjs")));
  for (const lib of ciLocalLibs(SCRIPTS)) {
    writeFileSync(join(root, "scripts", "lib", lib), readFileSync(join(SCRIPTS, "lib", lib)));
  }
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n");
  const git = (...a) =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], {
      cwd: dir,
      encoding: "utf8",
    });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "base");
  return { dir, root, git, script: join(root, "scripts", "ci-local.mjs") };
}

function ciLocal(repo, ...args) {
  const r = spawnSync(process.execPath, [repo.script, ...args], {
    cwd: repo.root,
    encoding: "utf8",
  });
  return { ...r, all: `${r.stdout}${r.stderr}` };
}

function worktrees(repo) {
  return repo.git("worktree", "list", "--porcelain").split("\n").filter((l) =>
    l.startsWith("worktree ")
  );
}

test("--commit checks the commit, not a working tree holding build output", () => {
  const repo = commitRepo();
  try {
    mkdirSync(join(repo.root, "dist"));
    writeFileSync(join(repo.root, "dist", "marker"), "built\n");

    const tree = ciLocal(repo);
    assert.equal(tree.status, 0, `the working tree has dist/, so this passes:\n${tree.all}`);

    const commit = ciLocal(repo, "--commit", "HEAD");
    assert.equal(commit.status, 1, `the commit has no dist/, as in CI:\n${commit.all}`);
    // The left-behind list names what the push will not carry.
    assert.match(
      commit.stdout,
      /Differs between this working tree and [0-9a-f]{8}; the check reads the commit's copy, which is what is pushed:\n {2}barwise\/dist\/marker/,
    );
    assert.equal(worktrees(repo).length, 1, "the worktree is removed after a failing run");
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("--commit passes a commit that holds what its gates need, and cleans up", () => {
  const repo = commitRepo();
  try {
    mkdirSync(join(repo.root, "dist"));
    writeFileSync(join(repo.root, "dist", "marker"), "committed\n");
    repo.git("add", "-f", "barwise/dist/marker");
    repo.git("commit", "-qm", "ship dist");

    const r = ciLocal(repo, "--commit", "HEAD");
    assert.equal(r.status, 0, r.all);
    assert.doesNotMatch(r.stdout, /Differs between this working tree/, "nothing is left behind");
    assert.equal(worktrees(repo).length, 1, "the worktree is removed after a passing run");
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("the left-behind list compares with the pushed commit, not HEAD", () => {
  // Pushing a ref that is not checked out: the working tree matches HEAD, so
  // `uncommittedPaths` would report nothing, yet probe.mjs differs from the
  // commit being checked. A tracked file deleted from the working tree is
  // listed too: the commit still holds it, so the check reads it and the
  // push carries it -- which is why the message says "differs", not "left
  // behind".
  const repo = commitRepo();
  try {
    const base = repo.git("rev-parse", "HEAD").trim();
    writeFileSync(join(repo.root, "scripts", "probe.mjs"), "process.exitCode = 0;\n");
    repo.git("commit", "-qam", "probe always passes");
    rmSync(join(repo.dir, ".gitignore"));

    const r = ciLocal(repo, "--commit", base);
    assert.match(r.stdout, / {2}barwise\/scripts\/probe\.mjs/);
    assert.match(r.stdout, /^ {2}\.gitignore$/m, "a deletion is a difference too");
    assert.equal(r.status, 1, "the base's probe still needs dist/");
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("--commit refuses (exit 2) a ref that names no commit, and a failed install", () => {
  const repo = commitRepo();
  try {
    const nothing = ciLocal(repo, "--commit", "no-such-ref");
    assert.equal(nothing.status, 2, nothing.all);
    assert.match(nothing.stderr, /no-such-ref does not name a commit/);

    const missing = ciLocal(repo, "--commit");
    assert.equal(missing.status, 2, missing.all);
    assert.match(missing.stderr, /needs a commit/);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }

  const broken = commitRepo({ deps: { "left-pad": "1.3.0" } });
  try {
    const r = ciLocal(broken, "--commit", "HEAD");
    assert.equal(r.status, 2, r.all);
    assert.match(r.stderr, /npm ci failed in the worktree/);
    assert.equal(worktrees(broken).length, 1, "the worktree is removed after a refusal");
  } finally {
    rmSync(broken.dir, { recursive: true, force: true });
  }
});

test("--commit holds this checkout's lock, so a second run stops", () => {
  const repo = commitRepo();
  try {
    // A live holder: this test process. ci-local refuses rather than run two
    // runs over one checkout (local-ci-isolation.spec.md).
    mkdirSync(join(repo.root, "node_modules"), { recursive: true });
    writeFileSync(
      join(repo.root, "node_modules", ".ci-local.lock"),
      JSON.stringify({ pid: process.pid, started: "test" }),
    );
    const r = ciLocal(repo, "--commit", "HEAD");
    // 2, not 1: no gate ran, so the hook must say "could not be checked".
    assert.equal(r.status, 2, r.all);
    assert.match(r.stderr, /ci:local is already running: pid \d+/);
    assert.equal(worktrees(repo).length, 1, "no worktree is created while the lock is held");
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("--commit refuses (exit 2) when it cannot make a temp directory, and frees the lock", () => {
  const repo = commitRepo();
  try {
    const r = spawnSync(process.execPath, [repo.script, "--commit", "HEAD"], {
      cwd: repo.root,
      encoding: "utf8",
      env: { ...process.env, TMPDIR: join(repo.dir, "no-such-dir") },
    });
    assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /could not set up the check/);
    assert.equal(
      existsSync(join(repo.root, "node_modules", ".ci-local.lock")),
      false,
      "the lock is released, not left for the next run",
    );
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("--commit removes a worktree a killed run left behind, and spares a live one", () => {
  const repo = commitRepo();
  // A pid that has certainly exited: a child we waited for.
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  const abandoned = join(tmpdir(), `barwise-commit-${dead}-abandoned`);
  const live = join(tmpdir(), `barwise-commit-${process.pid}-live`);
  try {
    repo.git("worktree", "add", "--detach", "--quiet", abandoned, "HEAD");
    repo.git("worktree", "add", "--detach", "--quiet", live, "HEAD");
    ciLocal(repo, "--commit", "HEAD");
    const paths = worktrees(repo).join("\n");
    assert.doesNotMatch(paths, /-abandoned/, "a dead owner's worktree is removed");
    assert.equal(existsSync(abandoned), false);
    assert.match(paths, /-live/, "a live owner's worktree is left alone");
  } finally {
    rmSync(abandoned, { recursive: true, force: true });
    rmSync(live, { recursive: true, force: true });
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

// --- the hook itself, with `npm` stubbed --------------------------------

/**
 * Run the real pre-push hook with ref lines on stdin and a stub `npm` that
 * records its arguments and exits with `exit`.
 */
function hook(lines, exit, setup) {
  const dir = mkdtempSync(join(tmpdir(), "barwise-hook-"));
  try {
    // The hook refuses a checkout with no node_modules before its first npm
    // call (docs/specs/hooks-in-worktrees.spec.md), so the fixture carries
    // the check and a node_modules for it to find.
    mkdirSync(join(dir, "barwise", "node_modules"), { recursive: true });
    writeFileSync(join(dir, "barwise", "node_modules", ".package-lock.json"), "{}\n");
    mkdirSync(join(dir, "barwise", "scripts", "hooks"), { recursive: true });
    copyFileSync(
      join(SCRIPTS, "hooks", "require-node-modules.sh"),
      join(dir, "barwise", "scripts", "hooks", "require-node-modules.sh"),
    );
    if (setup) lines = setup(dir);
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const log = join(dir, "npm.log");
    writeFileSync(
      join(bin, "npm"),
      `#!/bin/sh\necho "$*" >> "${log}"\nexit ${exit}\n`,
    );
    chmodSync(join(bin, "npm"), 0o755);
    const r = spawnSync("sh", [HOOK], {
      cwd: dir,
      input: lines.map((l) => `${l}\n`).join(""),
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` },
    });
    let calls = [];
    try {
      calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    } catch {
      // no calls
    }
    return { ...r, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const A = "a".repeat(40);
const B = "b".repeat(40);
const ZERO = "0".repeat(40);
const ref = (sha, name = "refs/heads/x") => `${name} ${sha} ${name} ${ZERO}`;

test("the hook checks each distinct pushed commit once, and skips a deletion", () => {
  const two = hook([ref(A, "refs/heads/x"), ref(B, "refs/heads/y")], 0);
  assert.equal(two.status, 0, two.stderr);
  assert.deepEqual(two.calls, [
    `run ci:local -- --commit ${A}`,
    `run ci:local -- --commit ${B}`,
  ]);

  const same = hook([ref(A, "refs/heads/x"), ref(A, "refs/heads/y")], 0);
  assert.deepEqual(same.calls, [`run ci:local -- --commit ${A}`]);

  const deletion = hook([ref(ZERO)], 0);
  assert.equal(deletion.status, 0);
  assert.deepEqual(deletion.calls, []);
});

test("the hook checks a branch and an annotated tag on one commit once", () => {
  // git hands the hook the TAG object's sha for an annotated tag; peeled, it
  // is the same commit as the branch, and one tree is checked once.
  let commit;
  const r = hook([], 0, (dir) => {
    const git = (...a) =>
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], {
        cwd: dir,
        encoding: "utf8",
      }).trim();
    writeFileSync(join(dir, "barwise", "x"), "x\n");
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "base");
    git("tag", "-a", "v1", "-m", "release");
    commit = git("rev-parse", "HEAD");
    const tagObject = git("rev-parse", "v1");
    assert.notEqual(tagObject, commit, "an annotated tag is its own object");
    return [ref(commit, "refs/heads/main"), ref(tagObject, "refs/tags/v1")];
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [`run ci:local -- --commit ${commit}`]);
});

test("the hook blocks a failing commit and a refused one, each with its own message", () => {
  const failed = hook([ref(A)], 1);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /CI would fail on a{40}/);

  const refused = hook([ref(A)], 2);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /a{40} could not be checked/);
  assert.doesNotMatch(refused.stderr, /CI would fail/);
});

// --- linked worktrees (barwise-hud) --------------------------------------

test("every hook sees the worktree's root when run from a linked worktree", () => {
  // git runs a hook in a linked worktree with GIT_DIR set and GIT_WORK_TREE
  // relative ("."). Each hook then cds into barwise/, and without a pin every
  // git command it starts took barwise/ for the top of the tree -- which is
  // how check:secrets refused every commit made from a worktree.
  const dir = mkdtempSync(join(tmpdir(), "barwise-linked-"));
  const tree = join(dir, "linked");
  try {
    const main = join(dir, "main");
    mkdirSync(join(main, "barwise", "scripts", "hooks"), { recursive: true });
    writeFileSync(join(main, "barwise", "x"), "x\n");
    // pre-commit and pre-merge-commit both run the shared tracker check,
    // which every real tree carries beside the hooks. With a tracker
    // staged it calls check-beads.sh, stubbed here to log the root it sees:
    // that is how pre-merge-commit, which runs nothing else, is held to
    // the same pin as the others.
    const log = join(dir, "top.log");
    const tracker = join("scripts", "hooks", "check-staged-tracker.sh");
    copyFileSync(join(SCRIPTS, "hooks", "check-staged-tracker.sh"), join(main, "barwise", tracker));
    // pre-commit's secrets step is a script beside it too; npm is stubbed
    // below, so it runs and passes.
    const secrets = join("scripts", "hooks", "check-staged-secrets.sh");
    copyFileSync(join(SCRIPTS, "hooks", "check-staged-secrets.sh"), join(main, "barwise", secrets));
    // pre-commit and pre-push refuse a checkout with no node_modules; the
    // worktree below gets one of its own.
    const requireCheck = join("scripts", "hooks", "require-node-modules.sh");
    copyFileSync(
      join(SCRIPTS, "hooks", "require-node-modules.sh"),
      join(main, "barwise", requireCheck),
    );
    writeFileSync(
      join(main, "barwise", "scripts", "check-beads.sh"),
      `#!/bin/sh\ngit rev-parse --show-toplevel >> "${log}"\nexit 0\n`,
    );
    mkdirSync(join(main, ".beads"));
    writeFileSync(join(main, ".beads", "issues.jsonl"), "{}\n");
    const git = (...a) =>
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], {
        cwd: main,
        encoding: "utf8",
      }).trim();
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "base");
    git("worktree", "add", "--detach", "--quiet", tree, "HEAD");
    const gitDir = join(main, ".git", "worktrees", "linked");
    mkdirSync(join(tree, "barwise", "node_modules"));
    writeFileSync(join(tree, "barwise", "node_modules", ".package-lock.json"), "{}\n");
    writeFileSync(join(tree, ".beads", "issues.jsonl"), "{}\n{}\n");
    execFileSync("git", ["add", ".beads/issues.jsonl"], { cwd: tree });

    const bin = join(dir, "bin");
    mkdirSync(bin);
    for (const stub of ["npm", "npx"]) {
      writeFileSync(
        join(bin, stub),
        `#!/bin/sh\ngit rev-parse --show-toplevel >> "${log}"\nexit 0\n`,
      );
      chmodSync(join(bin, stub), 0o755);
    }

    for (const name of ["pre-commit", "pre-push", "pre-merge-commit"]) {
      rmSync(log, { force: true });
      const r = spawnSync("sh", [join(dirname(HOOK), name)], {
        cwd: tree,
        input: `refs/heads/x ${A} refs/heads/x ${ZERO}\n`,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          GIT_DIR: gitDir,
          GIT_WORK_TREE: ".",
        },
      });
      assert.equal(r.status, 0, `${name}:\n${r.stdout}${r.stderr}`);
      const tops = readFileSync(log, "utf8").trim().split("\n");
      assert.ok(tops.length > 0, `${name} ran no stubbed command`);
      for (const top of tops) assert.equal(top, tree, `${name} saw ${top} as the root`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--commit gives dprint a cache of its own, removed with the worktree", () => {
  // dprint keys a compiled plugin by its path, which is inside a worktree
  // named afresh on every run, so the shared cache gained about 6 MB a run
  // that no later run could use (barwise-64k).
  const repo = commitRepo();
  const seen = join(repo.dir, "dprint-cache.txt");
  try {
    writeFileSync(
      join(repo.root, "scripts", "probe.mjs"),
      'import { existsSync, writeFileSync } from "node:fs";\n'
        + 'const dir = process.env.DPRINT_CACHE_DIR ?? "";\n'
        + `writeFileSync(${JSON.stringify(seen)}, dir);\n`
        + "process.exitCode = existsSync(dir) ? 0 : 1;\n",
    );
    repo.git("commit", "-qam", "probe records the dprint cache");
    const parent = join(repo.dir, "tmp");
    mkdirSync(parent);
    const r = spawnSync(process.execPath, [repo.script, "--commit", "HEAD"], {
      cwd: repo.root,
      encoding: "utf8",
      env: { ...process.env, TMPDIR: parent },
    });
    assert.equal(r.status, 0, `the cache exists while the gates run:\n${r.stdout}${r.stderr}`);
    const cache = readFileSync(seen, "utf8");
    assert.ok(cache.startsWith(join(parent, "barwise-dprint-")), cache);
    assert.ok(!existsSync(cache), "the cache is removed with the worktree");
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("--commit's run in the fresh worktree is not pointed at the pushing checkout", () => {
  // The hook pins an absolute GIT_WORK_TREE for its own commands. Passed on to
  // the run in the fresh worktree, it would make every git command there read
  // the pushing checkout instead of the commit.
  const repo = commitRepo();
  try {
    writeFileSync(
      join(repo.root, "scripts", "probe.mjs"),
      'import { execFileSync } from "node:child_process";\n'
        + 'import { resolve } from "node:path";\n'
        + 'const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });\n'
        + "const alternates = process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES;\n"
        + "const shared = alternates === process.env.EXPECTED_ALTERNATES;\n"
        + 'process.exitCode = top.trim() === resolve(process.cwd(), "..") && shared ? 0 : 1;\n',
    );
    repo.git("commit", "-qam", "probe checks the top of the tree");

    const r = spawnSync(process.execPath, [repo.script, "--commit", "HEAD"], {
      cwd: repo.root,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_DIR: join(repo.dir, ".git"),
        GIT_WORK_TREE: repo.dir,
        // The shared object store is the repository's, not the checkout's:
        // the run must keep it, or a commit that lives only there is lost.
        GIT_ALTERNATE_OBJECT_DIRECTORIES: join(repo.dir, ".git", "objects"),
        EXPECTED_ALTERNATES: join(repo.dir, ".git", "objects"),
      },
    });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});
