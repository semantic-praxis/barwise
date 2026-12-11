/**
 * Files at a package's root that state a shared shape take it from its one
 * owner (barwise-970).
 *
 * The duplication audit cannot see these files: what repeats in them is
 * shape, not a literal it can key, and they are too short for clone
 * detection at a useful threshold (scripts/audit-duplication.mjs, Scope).
 * Twelve vitest.config.ts files restated one test shape for the life of the
 * repository until barwise-960 moved it into vitest.shared.ts. This test is
 * what keeps a thirteenth from restating it again.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const BARWISE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACKAGES = join(BARWISE, "packages");

/** Every workspace package, by directory name. */
const packages = readdirSync(PACKAGES)
  .filter((name) => existsSync(join(PACKAGES, name, "package.json")))
  .sort();

test("the package list is the workspace's", () => {
  // Every assertion below is a loop over this list, so an empty list would
  // pass them all.
  assert.ok(packages.length >= 12, `found ${packages.length} packages: ${packages.join(", ")}`);
  assert.ok(packages.includes("core") && packages.includes("vscode"), packages.join(", "));
});

test("every package's vitest.config.ts takes its shape from vitest.shared.ts", () => {
  const problems = [];
  for (const pkg of packages) {
    const file = join(PACKAGES, pkg, "vitest.config.ts");
    if (!existsSync(file)) {
      problems.push(`${pkg}: no vitest.config.ts`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    if (!/^import \{ barwiseVitestConfig \} from "\.\.\/\.\.\/vitest\.shared\.js";$/m.test(text)) {
      problems.push(`${pkg}: does not import barwiseVitestConfig from vitest.shared`);
    }
    // The default export is the shared shape for this package, and the file
    // states no test block of its own beside it.
    if (!text.includes(`export default defineConfig(barwiseVitestConfig("${pkg}", {`)) {
      problems.push(`${pkg}: its default export is not barwiseVitestConfig("${pkg}", ...)`);
    }
    if (/\btest\s*:\s*\{/.test(text)) {
      problems.push(`${pkg}: states a test block of its own`);
    }
  }
  assert.deepEqual(problems, []);
});
