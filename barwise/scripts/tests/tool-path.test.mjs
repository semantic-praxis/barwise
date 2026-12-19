/**
 * Tests for the restricted PATH the installer tests build (tool-path.mjs).
 *
 * CI has no wrapper on PATH, so without these a regression to "link the
 * first match only" would pass there and fail only in a hosted session,
 * which is how it was found (barwise-m5f). The first test supplies its own
 * forwarding wrapper, so the behaviour is exercised wherever the suite runs.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { spawnBounded, toolPath } from "./tool-path.mjs";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "barwise-tool-path-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function exe(path, body) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

/**
 * A wrapper that forwards to the next `greet` on PATH after its own entry,
 * and fails as a shell does when there is none. The shape of the wrapper a
 * hosted session puts ahead of `rm`. It says on stderr that it ran, so a
 * test can tell a call that went through it from one that went around it.
 */
const FORWARD = [
  "echo 'wrapper ran' >&2",
  "seen=",
  "old_ifs=$IFS; IFS=:",
  "for d in $PATH; do",
  '  if [ -n "$seen" ] && [ -x "$d/greet" ]; then IFS=$old_ifs; exec "$d/greet" "$@"; fi',
  '  if [ "$d/greet" -ef "$0" ]; then seen=1; fi',
  "done",
  "echo 'greet: command not found' >&2",
  "exit 127",
].join("\n");

test("a forwarding wrapper first on PATH still reaches the tool behind it", (t) => {
  const dir = tempDir(t);
  const wrapper = join(dir, "wrapper");
  const real = join(dir, "real");
  mkdirSync(wrapper);
  mkdirSync(real);
  exe(join(wrapper, "greet"), FORWARD);
  exe(join(real, "greet"), 'echo "real greet: $1"');
  // `greet` is read from these two directories alone, so the count below is
  // this test's own and not the host's: `sh` can have any number of matches.
  const greet = toolPath(t, ["greet"], [wrapper, real].join(delimiter));
  const path = [greet, toolPath(t, ["sh"])].join(delimiter);
  const r = spawnSync("sh", ["-c", "greet hello"], { encoding: "utf8", env: { PATH: path } });

  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(r.stdout, "real greet: hello\n");
  // The tool was reached through the wrapper, not around it: a PATH that put
  // the real tool first would print the same line and skip the wrapper.
  assert.equal(r.stderr, "wrapper ran\n");
  assert.equal(greet.split(delimiter).length, 2, greet);
});

test("one file reached by two PATH entries is linked once", (t) => {
  const dir = tempDir(t);
  const real = join(dir, "real");
  const alias = join(dir, "alias");
  mkdirSync(real);
  exe(join(real, "greet"), "echo real");
  // `alias` is a link to `real`, as /bin is to /usr/bin on a merged-usr system.
  symlinkSync(real, alias);

  const path = toolPath(t, ["greet"], [alias, real].join(delimiter));

  assert.equal(path.split(delimiter).length, 1, path);
});

test("a relative PATH entry is linked by its absolute path", (t) => {
  const dir = tempDir(t);
  mkdirSync(join(dir, "sub"));
  exe(join(dir, "sub", "greet"), "echo real");
  // The shell reads a relative entry against the working directory; a link
  // is read against its own. Kept relative, "sub/greet" would be looked for
  // beside the link and dangle. The entry is a bare name under a directory
  // this test moves into, because a "../.." path from the repository can
  // reach the same file from the link's directory by coincidence of depth.
  const cwd = process.cwd();
  let path;
  process.chdir(dir);
  try {
    path = toolPath(t, ["greet", "sh"], ["sub", process.env.PATH].join(delimiter));
  } finally {
    process.chdir(cwd);
  }
  const r = spawnSync("sh", ["-c", "greet"], { encoding: "utf8", env: { PATH: path } });

  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(r.stdout, "real\n");
});

test("a directory or a file that cannot be run is not a match", (t) => {
  const dir = tempDir(t);
  const folder = join(dir, "folder");
  const plain = join(dir, "plain");
  const real = join(dir, "real");
  mkdirSync(join(folder, "greet"), { recursive: true });
  mkdirSync(plain);
  writeFileSync(join(plain, "greet"), "#!/bin/sh\necho plain\n");
  chmodSync(join(plain, "greet"), 0o644);
  mkdirSync(real);
  exe(join(real, "greet"), "echo real");

  const path = toolPath(t, ["greet"], [folder, plain, real].join(delimiter));

  // One directory, holding the one file a shell could run.
  assert.equal(path.split(delimiter).length, 1, path);
});

test("a tool that is nowhere on PATH is a thrown error, not an empty PATH", (t) => {
  const dir = tempDir(t);
  assert.throws(
    () => toolPath(t, ["no-such-tool-barwise"], dir),
    /needs no-such-tool-barwise on PATH/,
  );
  // No tools would be an empty string, and `${bin}:` ends in an empty PATH
  // entry, which a shell reads as the current directory.
  assert.throws(() => toolPath(t, [], dir), /needs at least one tool/);
});

test("a wrapper that calls itself fails the test that ran it, and leaves no process behind", (t) => {
  // The failure tool-path.mjs assumes away (barwise-r2j): a wrapper that runs its tool by
  // name again. Each level records its pid, so the test can see the whole
  // chain was stopped, not only the first process.
  const dir = tempDir(t);
  const pids = join(dir, "pids");
  exe(join(dir, "greet"), `echo $$ >> "${pids}"\nsleep 0.02\ngreet`);
  assert.throws(
    () => spawnBounded("/bin/sh", ["-c", "greet"], { env: { PATH: `${dir}:/bin:/usr/bin` } }, 500),
    /sh -c greet did not finish within 500 ms/,
  );
  const levels = readFileSync(pids, "utf8").trim().split("\n");
  assert.ok(levels.length > 1, "the wrapper recursed");
  // A killed process whose parent died too waits for init to reap it, and an
  // init that never does (a container's) leaves it a zombie: ended, but still
  // answering signal 0. So "alive" is any state but Z, read from ps, which
  // exits non-zero for a pid that is gone.
  const alive = levels.filter((pid) => {
    const r = spawnSync("ps", ["-o", "stat=", "-p", pid], { encoding: "utf8" });
    return r.status === 0 && !r.stdout.trim().startsWith("Z");
  });
  assert.deepEqual(alive, [], "every level of the chain was killed");
});
