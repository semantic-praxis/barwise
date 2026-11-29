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
 */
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
import { delimiter, join, resolve } from "node:path";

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
 * a test that needs it cannot say anything without it.
 */
export function toolPath(t, tools, pathEnv = process.env.PATH ?? "") {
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
