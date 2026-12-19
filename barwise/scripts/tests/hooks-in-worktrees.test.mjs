/**
 * The tracked git hooks, run for real by git in a temporary repository with
 * a linked worktree (docs/specs/hooks-in-worktrees.spec.md, barwise-qma).
 *
 * The real runner, stubs, hook scripts and installer are copied in; only
 * npm and npx are fakes, placed in barwise/node_modules/.bin where the
 * runner's PATH entry finds them. So each case reads git's own exit status
 * over the files that ship, not a stand-in for them.
 *
 * Every git process gets an environment with the caller's GIT_* removed:
 * this file runs inside the real pre-commit (turbo) and pre-push
 * (ci:local), where git has set GIT_DIR and GIT_INDEX_FILE, and an inherited
 * one would point these commands at the outer repository (barwise-hud).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const BARWISE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPO = join(BARWISE, "..");
const HOOKS = ["pre-commit", "pre-merge-commit", "pre-push"];

const cleanups = [];
after(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
});

function env(extra = {}) {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_")) out[k] = v;
  return {
    ...out,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
    ...extra,
  };
}

function git(cwd, args, extra) {
  return spawnSync("git", args, { cwd, encoding: "utf8", env: env(extra) });
}

function ok(r) {
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  return r.stdout.trim();
}

/**
 * A repository holding the shipped hook files, installed through the real
 * installer, with a bare remote and a linked worktree on a branch `side`.
 */
function repo() {
  const root = mkdtempSync(join(tmpdir(), "barwise-hooks-"));
  cleanups.push(root);
  const main = join(root, "main");
  mkdirSync(join(main, "barwise", "scripts"), { recursive: true });
  cpSync(join(BARWISE, ".githooks"), join(main, "barwise", ".githooks"), { recursive: true });
  cpSync(join(BARWISE, ".husky"), join(main, "barwise", ".husky"), {
    recursive: true,
    filter: (src) => !src.includes(`${join(".husky", "_")}`),
  });
  cpSync(join(BARWISE, "scripts", "hooks"), join(main, "barwise", "scripts", "hooks"), {
    recursive: true,
  });
  cpSync(
    join(BARWISE, "scripts", "install-hooks.mjs"),
    join(main, "barwise", "scripts", "install-hooks.mjs"),
  );
  writeFileSync(join(main, ".gitignore"), "node_modules/\n");
  ok(git(main, ["init", "-q", "-b", "main"]));
  ok(git(main, ["add", "-A"]));
  ok(git(main, ["commit", "-q", "--no-verify", "-m", "init"]));
  const install = spawnSync("node", ["barwise/scripts/install-hooks.mjs"], {
    cwd: main,
    encoding: "utf8",
    env: env(),
  });
  ok(install);
  const remote = join(root, "remote.git");
  ok(git(root, ["init", "-q", "--bare", remote]));
  ok(git(main, ["remote", "add", "origin", remote]));
  const wt = join(root, "wt");
  ok(git(main, ["worktree", "add", "-q", "-b", "side", wt]));
  return { root, main, wt, log: join(root, "calls.log") };
}

/** Fake npm and npx in the checkout's barwise/node_modules/.bin. */
function installFakes(checkout, log) {
  const bin = join(checkout, "barwise", "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  // npm's hidden lockfile, which a completed install writes; the hooks'
  // check reads it rather than the directory.
  writeFileSync(join(checkout, "barwise", "node_modules", ".package-lock.json"), "{}\n");
  for (const name of ["npm", "npx"]) {
    const file = join(bin, name);
    writeFileSync(
      file,
      `#!/bin/sh\necho "${name} $*" >>"${log}"\ncase "$*" in *lint-staged*) exit "\${FAKE_LINT_EXIT:-0}" ;; esac\nexit 0\n`,
    );
    chmodSync(file, 0o755);
  }
}

const calls = (fx) => (existsSync(fx.log) ? readFileSync(fx.log, "utf8").trim().split("\n") : []);

test("the installer points core.hooksPath at the tracked directory, from the top or from barwise/", () => {
  const fx = repo();
  assert.equal(ok(git(fx.main, ["config", "--get", "core.hooksPath"])), "barwise/.githooks");
  ok(git(fx.main, ["config", "--unset", "core.hooksPath"]));
  ok(
    spawnSync("node", ["scripts/install-hooks.mjs"], {
      cwd: join(fx.main, "barwise"),
      encoding: "utf8",
      env: env(),
    }),
  );
  assert.equal(ok(git(fx.main, ["config", "--get", "core.hooksPath"])), "barwise/.githooks");
});

test("a commit from a linked worktree with no node_modules is refused by name", () => {
  const fx = repo();
  const head = ok(git(fx.wt, ["rev-parse", "HEAD"]));
  const r = git(fx.wt, ["commit", "--allow-empty", "-m", "probe"]);
  assert.notEqual(r.status, 0, "the commit went through with no hook run");
  assert.match(r.stderr, /pre-commit: cannot run in \S*wt: barwise\/node_modules is missing/);
  assert.match(r.stderr, /npm --prefix barwise ci/);
  assert.match(r.stderr, /--no-verify/);
  assert.equal(ok(git(fx.wt, ["rev-parse", "HEAD"])), head);

  // An install stopped partway: the directory, with no hidden lockfile.
  mkdirSync(join(fx.wt, "barwise", "node_modules", ".bin"), { recursive: true });
  const partial = git(fx.wt, ["commit", "--allow-empty", "-m", "probe"]);
  assert.notEqual(partial.status, 0, "a half-installed node_modules let the commit through");
  assert.match(partial.stderr, /missing or incomplete/);
});

test("with node_modules present the worktree runs the hook script, and its failure fails the commit", () => {
  const fx = repo();
  installFakes(fx.wt, fx.log);
  ok(git(fx.wt, ["commit", "-q", "--allow-empty", "-m", "passes"]));
  assert.ok(calls(fx).includes("npx lint-staged"), calls(fx).join("\n"));
  assert.ok(calls(fx).includes("npm run build"), calls(fx).join("\n"));

  const head = ok(git(fx.wt, ["rev-parse", "HEAD"]));
  const r = git(fx.wt, ["commit", "--allow-empty", "-m", "fails"], { FAKE_LINT_EXIT: "3" });
  assert.notEqual(r.status, 0, "a failing hook script let the commit through");
  assert.match(r.stderr, /pre-commit hook failed \(code 3\)/);
  assert.doesNotMatch(r.stderr, /was not found in PATH/);
  assert.equal(ok(git(fx.wt, ["rev-parse", "HEAD"])), head);
});

test("a clean merge commit needs nothing installed", () => {
  const fx = repo();
  ok(git(fx.main, ["checkout", "-q", "-b", "other"]));
  ok(git(fx.main, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "other"]));
  ok(git(fx.main, ["checkout", "-q", "main"]));
  const r = git(fx.wt, ["merge", "--no-ff", "-m", "merge other", "other"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(ok(git(fx.wt, ["log", "-1", "--format=%s"])), "merge other");
});

test("pre-push: ref lines reach the script; a deletion needs nothing installed; a commit needs node_modules", () => {
  const fx = repo();
  ok(git(fx.wt, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "to push"]));
  const sha = ok(git(fx.wt, ["rev-parse", "HEAD"]));

  const refused = git(fx.wt, ["push", "-q", "origin", "side"]);
  assert.notEqual(refused.status, 0, "a push with a commit to check ran no check");
  assert.match(refused.stderr, /pre-push: cannot run in \S*wt: barwise\/node_modules is missing/);

  ok(git(fx.wt, ["push", "-q", "--no-verify", "origin", "side"]));
  const deleted = git(fx.wt, ["push", "-q", "origin", "--delete", "side"]);
  assert.equal(deleted.status, 0, deleted.stderr);

  installFakes(fx.wt, fx.log);
  ok(git(fx.wt, ["push", "-q", "origin", "side"]));
  assert.ok(calls(fx).includes(`npm run ci:local -- --commit ${sha}`), calls(fx).join("\n"));
});

test("the tracked hook files are committed executable, and the stubs agree", () => {
  const r = spawnSync("git", ["ls-files", "-s", "barwise/.githooks"], {
    cwd: REPO,
    encoding: "utf8",
    env: env(),
  });
  ok(r);
  const modes = Object.fromEntries(
    r.stdout.trim().split("\n").map((line) => {
      const [meta, path] = line.split("\t");
      return [path.replace("barwise/.githooks/", ""), meta.split(" ")[0]];
    }),
  );
  assert.deepEqual(Object.keys(modes).sort(), [...HOOKS, "run"].sort());
  for (const [name, mode] of Object.entries(modes)) {
    assert.equal(mode, "100755", `${name} is ${mode}`);
  }
  // The three stubs are one file in three places; the runner takes the hook
  // name from $0, so nothing in a stub may differ.
  const [first, ...rest] = HOOKS.map((h) => readFileSync(join(BARWISE, ".githooks", h), "utf8"));
  for (const [i, body] of rest.entries()) {
    assert.equal(body, first, `${HOOKS[i + 1]} differs from ${HOOKS[0]}`);
  }
  assert.match(first, /^#!\/bin\/sh\n/);
  assert.match(first, /^\. "\$\(dirname "\$0"\)\/run"$/m);
});
