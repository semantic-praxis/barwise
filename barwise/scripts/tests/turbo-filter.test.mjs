/**
 * Pins which packages a turbo filter selects, because a rebuild with the
 * wrong one leaves a stale bundle behind and nothing says so.
 *
 * barwise-r7j: a core file was mutated, everything rebuilt and tested, the
 * file restored, and `turbo run build --filter=@barwise/core...` run again.
 * The vscode bundle, which inlines core, still held the mutation. Turbo's
 * cache was not at fault: `<pkg>...` selects the package and what it
 * depends on, so that filter rebuilds core alone and never touches the
 * bundle. `...<pkg>` selects the package and what depends on it, and after
 * a revert it replays the cached original bundle (measured 2026-12-11).
 * The assertion-audit skill and CLAUDE.md say which to use; this test
 * fails if turbo stops meaning what they say. A dry run builds nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const BARWISE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TURBO = join(BARWISE, "node_modules", ".bin", "turbo");

function selected(filter) {
  const r = spawnSync(TURBO, ["run", "build", `--filter=${filter}`, "--dry=json"], {
    cwd: BARWISE,
    encoding: "utf8",
    env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
  });
  assert.equal(r.status, 0, `turbo --dry=json for ${filter} exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout).tasks.map((t) => t.package).sort();
}

test("<pkg>... selects the package and its dependencies, not what depends on it", () => {
  assert.deepEqual(selected("@barwise/core..."), ["@barwise/core"]);
  assert.ok(selected("barwise-vscode...").includes("@barwise/core"));
});

test("...<pkg> selects what depends on the package, the vscode bundle included", () => {
  const dependents = selected("...@barwise/core");
  assert.ok(dependents.includes("barwise-vscode"), dependents.join(", "));
  assert.ok(dependents.includes("@barwise/core"), dependents.join(", "));
});
