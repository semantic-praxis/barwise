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
 *
 * The config is read as TypeScript, not as text: its default export must be
 * the shared call itself, so a comment cannot satisfy the check and a
 * `mergeConfig` or a spread around the call cannot override the shape.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const BARWISE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACKAGES = join(BARWISE, "packages");

/** Every workspace package, from the package graph's authority. */
const packages = Object.keys(require("../lib/intended.cjs")).sort();

test("the package list is the workspace's", () => {
  // Every assertion below is a loop over this list, so an empty or wrong
  // list would pass them all: it must name exactly the directories under
  // packages/ that hold a package.json.
  const onDisk = readdirSync(PACKAGES)
    .filter((name) => existsSync(join(PACKAGES, name, "package.json")))
    .sort();
  assert.ok(packages.includes("core") && packages.includes("vscode"), packages.join(", "));
  assert.deepEqual(packages, onDisk);
});

/** Why a config's default export is not `defineConfig(barwiseVitestConfig("<pkg>", ...))`, or null. */
function configProblem(pkg, text) {
  const source = ts.createSourceFile("vitest.config.ts", text, ts.ScriptTarget.Latest, true);
  const defaults = source.statements.filter(ts.isExportAssignment);
  if (defaults.length !== 1) return `${defaults.length} default exports`;
  // Each name imported as itself, not aliased and not as a type, from its
  // one source; a local function of the same name would bypass the shape.
  const imports = (name, from) =>
    source.statements.some((s) =>
      ts.isImportDeclaration(s) && s.moduleSpecifier.text === from && !s.importClause?.isTypeOnly
      && s.importClause?.namedBindings?.elements?.some((e) =>
        e.name.text === name && e.propertyName === undefined && !e.isTypeOnly
      )
    );
  if (!imports("barwiseVitestConfig", "../../vitest.shared.js")) {
    return "does not import barwiseVitestConfig from ../../vitest.shared.js";
  }
  if (!imports("defineConfig", "vitest/config")) {
    return "does not import defineConfig from vitest/config";
  }
  const outer = defaults[0].expression;
  const isCall = (node, name) =>
    ts.isCallExpression(node) && ts.isIdentifier(node.expression)
    && node.expression.text === name && node.arguments.length >= 1;
  if (!isCall(outer, "defineConfig") || outer.arguments.length !== 1) {
    return "default export is not defineConfig(<one argument>)";
  }
  const inner = outer.arguments[0];
  if (!isCall(inner, "barwiseVitestConfig")) {
    return "defineConfig's argument is not barwiseVitestConfig(...)";
  }
  const name = inner.arguments[0];
  if (!ts.isStringLiteral(name) || name.text !== pkg) {
    return `barwiseVitestConfig is called for ${name.getText(source)}, not "${pkg}"`;
  }
  return null;
}

test("every package's vitest.config.ts takes its shape from vitest.shared.ts", () => {
  const problems = [];
  for (const pkg of packages) {
    const file = join(PACKAGES, pkg, "vitest.config.ts");
    if (!existsSync(file)) {
      problems.push(`${pkg}: no vitest.config.ts`);
      continue;
    }
    const problem = configProblem(pkg, readFileSync(file, "utf8"));
    if (problem) problems.push(`${pkg}: ${problem}`);
    // A script that points vitest at another config skips this one.
    const scripts = JSON.parse(readFileSync(join(PACKAGES, pkg, "package.json"), "utf8")).scripts;
    for (const [name, command] of Object.entries(scripts ?? {})) {
      if (/\bvitest\b/.test(command) && /(?:^|\s)(?:--config|-c)(?:[\s=]|$)/.test(command)) {
        problems.push(`${pkg}: script ${name} runs vitest with its own config`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("the config reader refuses what it was written to refuse", () => {
  const good = 'import { defineConfig } from "vitest/config";\n'
    + 'import { barwiseVitestConfig } from "../../vitest.shared.js";\n'
    + 'export default defineConfig(barwiseVitestConfig("dbt", { coverage: { kind: "whole-src" } }));\n';
  assert.equal(configProblem("dbt", good), null);
  const cases = {
    "the shared call only in a comment": [
      good.replace(
        /export default .*\n/,
        '// export default defineConfig(barwiseVitestConfig("dbt", {}));\n'
          + "export default defineConfig({ test: { testTimeout: 5000 } });\n",
      ),
      /argument is not barwiseVitestConfig/,
    ],
    "the shared call wrapped in mergeConfig": [
      good.replace(
        /export default (.*);\n/,
        "export default mergeConfig($1, { test: { testTimeout: 5000 } });\n",
      ),
      /default export is not defineConfig/,
    ],
    "a second default export after the shared one": [
      good + "export default defineConfig({ test: { testTimeout: 5000 } });\n",
      /2 default exports/,
    ],
    "another package's shape": [good.replace('"dbt"', '"core"'), /not "dbt"/],
    "the import from elsewhere": [
      good.replace("../../vitest.shared.js", "./local.js"),
      /does not import barwiseVitestConfig/,
    ],
    "another helper imported under the shared name": [
      good.replace("{ barwiseVitestConfig }", "{ otherShape as barwiseVitestConfig }"),
      /does not import barwiseVitestConfig/,
    ],
    "a local defineConfig that rewrites the shape": [
      good.replace(
        'import { defineConfig } from "vitest/config";\n',
        "const defineConfig = (c) => ({ ...c, test: { ...c.test, testTimeout: 5000 } });\n",
      ),
      /does not import defineConfig from vitest\/config/,
    ],
  };
  for (const [label, [text, reason]] of Object.entries(cases)) {
    assert.match(configProblem("dbt", text) ?? "accepted", reason, label);
  }
});
