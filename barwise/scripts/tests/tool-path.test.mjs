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
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { toolPath } from "./tool-path.mjs";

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
 * hosted session puts ahead of `rm`.
 */
const FORWARD = [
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
  const from = [wrapper, real, process.env.PATH].join(delimiter);

  const path = toolPath(t, ["greet", "sh"], from);
  const r = spawnSync("sh", ["-c", "greet hello"], { encoding: "utf8", env: { PATH: path } });

  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(r.stdout, "real greet: hello\n");
  // The wrapper is still first: the tool was reached through it, not around it.
  assert.equal(path.split(delimiter).length >= 2, true, path);
  const first = spawnSync("sh", ["-c", "command -v greet"], {
    encoding: "utf8",
    env: { PATH: path },
  });
  assert.equal(first.stdout.trim(), join(path.split(delimiter)[0], "greet"));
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

test("a tool that is nowhere on PATH is a thrown error, not an empty PATH", (t) => {
  const dir = tempDir(t);
  assert.throws(
    () => toolPath(t, ["no-such-tool-barwise"], dir),
    /needs no-such-tool-barwise on PATH/,
  );
});
