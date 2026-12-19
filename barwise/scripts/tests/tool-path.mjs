/**
 * A restricted PATH for a stand-in test: links to exactly the tools named,
 * and nothing else from the directories they live in.
 *
 * The installer tests run a script against stand-ins for `curl`, `tar` and
 * the tool being installed. Their PATH is the stand-in directory plus what
 * this returns, never /usr/bin: a packaged gitleaks or uv there would answer
 * instead of the stand-in.
 *
 * EVERY match on PATH is linked, in PATH order, each depth in its own
 * directory, and the directories are returned joined by ":". Linking only
 * the first match is wrong when that match forwards: a wrapper that checks
 * its arguments and then runs "the next rm on PATH" finds no next rm, and
 * the script under test dies with `rm: command not found`, exit 127, in
 * whatever it was doing. Hosted sessions put exactly such a wrapper first
 * on PATH from 2026-11-24, and seven installer tests failed there while
 * passing in CI, which has none (barwise-m5f). With every depth present the
 * wrapper finds its target, and it stays in the chain: nothing here skips
 * it.
 *
 * Two spellings of one file (`/bin/rm` and `/usr/bin/rm` where /bin is a
 * link to /usr/bin) count once, by resolved path, so a forwarding wrapper is
 * not handed itself, or the same binary twice.
 *
 * ASSUMED of a forwarding wrapper: it finds its own PATH entry by the path
 * it was called by (`$0`, or `-ef` against it), as the hosted `rm` wrapper
 * and the stand-in in tool-path.test.mjs do. Every match here is reached
 * through a link, so a wrapper that looked for its resolved location
 * instead would not find it on this PATH, and one that then ran the tool by
 * name again would call itself without end.
 */
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";

/** Each distinct executable file named `tool` on `pathEnv`, in PATH order. */
function everyMatch(tool, pathEnv) {
  const seen = new Set();
  const found = [];
  for (const dir of pathEnv.split(delimiter)) {
    // A relative entry, or an empty one, means the current directory to the
    // shell. The link is read from its own directory, so its target has to be
    // absolute: a relative one dangles, or names the link itself.
    const file = resolve(dir, tool);
    let real;
    try {
      accessSync(file, constants.X_OK);
      if (!statSync(file).isFile()) continue;
      real = realpathSync(file);
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    found.push(file);
  }
  return found;
}

/**
 * The PATH fragment described above, for `tools`, read from `pathEnv`.
 * Removed when the test `t` ends. Throws when a tool is nowhere on PATH:
 * a test that needs it cannot say anything without it. Throws on an empty
 * list too: the result would be an empty string, and a caller's
 * `${bin}:${toolPath(...)}` would then end in an empty PATH entry, which a
 * shell reads as the current directory, the thing this PATH exists to keep
 * out.
 */
export function toolPath(t, tools, pathEnv = process.env.PATH ?? "") {
  if (tools.length === 0) throw new Error("toolPath needs at least one tool");
  const root = mkdtempSync(join(tmpdir(), "barwise-tools-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dirs = [];
  for (const tool of tools) {
    const found = everyMatch(tool, pathEnv);
    if (found.length === 0) throw new Error(`this test needs ${tool} on PATH`);
    found.forEach((file, depth) => {
      if (dirs[depth] === undefined) {
        dirs[depth] = join(root, String(depth));
        mkdirSync(dirs[depth]);
      }
      symlinkSync(file, join(dirs[depth], tool));
    });
  }
  return dirs.join(delimiter);
}

/**
 * spawnSync for a test that runs a script on such a PATH, bounded by `ms`.
 *
 * The assumption above can fail without anything here noticing: a wrapper
 * that runs the tool by name again calls itself without end, and a bare
 * spawnSync waits on it until the harness kills the whole suite, naming no
 * test (barwise-r2j). Past `ms` this kills the child's whole process group,
 * since a recursing wrapper is a chain of processes, not one, and throws, so
 * the test that started it fails by name. The child leads its own group
 * (`detached`) so that the kill cannot reach the test runner.
 */
export function spawnBounded(command, args, options = {}, ms = 60_000) {
  const r = spawnSync(command, args, {
    ...options,
    timeout: ms,
    killSignal: "SIGKILL",
    detached: true,
  });
  if (r.error?.code === "ETIMEDOUT") {
    try {
      process.kill(-r.pid, "SIGKILL");
    } catch {
      // The group had already ended with its leader.
    }
    throw new Error(
      `${basename(command)} ${
        args.map((a) => basename(a)).join(" ")
      } did not finish within ${ms} ms. `
        + "A forwarding wrapper on PATH that runs its tool by name again would do this; see tool-path.mjs.",
    );
  }
  return r;
}
