#!/usr/bin/env node
/**
 * Point git at the tracked hook directory, barwise/.githooks
 * (docs/specs/hooks-in-worktrees.spec.md). Run by `npm run prepare` and
 * `make hooks`.
 *
 * The path is relative, so each worktree resolves it against its own root
 * and runs its own branch's hooks. That is only safe because the directory
 * is tracked: husky's generated one was gitignored, `.npmrc`'s
 * ignore-scripts kept `npm ci` from creating it, and a linked worktree ran
 * no hook at all, silently (barwise-qma).
 *
 * Exit 0 installed, and also when there is nothing to install into: no git
 * repository (an unpacked archive), or a repository whose top is not this
 * script's own checkout (barwise unpacked inside another project's
 * checkout, whose repository is not ours to configure). It says so and lets
 * the install go on, as install-merge-driver.mjs does beside it. Exit 1
 * when setting the config fails.
 */
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOOKS_PATH = "barwise/.githooks";

const OURS = join(dirname(fileURLToPath(import.meta.url)), "..", ".githooks");

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function main() {
  let top;
  try {
    top = git(["rev-parse", "--show-toplevel"]);
  } catch {
    console.error("install-hooks: not inside a git repository; nothing installed.");
    return 0;
  }
  const theirs = join(top, HOOKS_PATH);
  if (!existsSync(theirs) || realpathSync(theirs) !== realpathSync(OURS)) {
    console.error(
      `install-hooks: the repository at ${top} is not this checkout's own; nothing installed.`,
    );
    return 0;
  }
  try {
    git(["-C", top, "config", "core.hooksPath", HOOKS_PATH]);
  } catch (err) {
    console.error(`install-hooks: could not set core.hooksPath: ${err.message}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
