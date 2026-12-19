/**
 * The syntax errors a file's text has, read as the kind of file its path
 * names (barwise-iyi).
 *
 * mutate.mjs asks this of the original and of the mutant. A mutant that
 * does not parse fails the command before any test looks at it: vitest's
 * transform, `node` loading the module, or a model reader throws, and the
 * exit status is the same 1 a failing assertion gives. CAUGHT would then be
 * a false kill.
 *
 * WHAT COUNTS AS SYNTAX. For JavaScript and TypeScript it is what `node`
 * refuses to load, early errors included: `await` outside an async
 * function, a duplicate `let`, an export of an undeclared name. The
 * TypeScript parser alone misses those (it leaves them to its checker), so
 * TypeScript is transpiled and the output handed to `node --check`, which
 * runs the same parser `node` and vitest load with. A type error is not
 * syntax: a command that type-checks is entitled to report it as its catch.
 *
 * Kinds read: .js .mjs .cjs .jsx .ts .mts .cts .tsx; .json (strictly, or as
 * JSONC for tsconfig and jsconfig files and anything under .vscode/, which
 * their readers accept); .jsonl (each line); .yaml and .yml. Anything else,
 * a shell or Python file included, returns null: not read, so a mutant of
 * it can still read as a false CAUGHT.
 *
 * The parsers are the workspace's own devDependencies (typescript, yaml),
 * loaded relative to this file, so the caller's cwd does not change which
 * copy. A missing node_modules throws with `code: "MODULE_NOT_FOUND"`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, sep } from "node:path";

const load = createRequire(import.meta.url);

const TRANSPILED = new Set([".ts", ".tsx", ".mts", ".cts", ".jsx"]);
const PLAIN = new Set([".js", ".mjs", ".cjs"]);

/** The `type` of the nearest package.json above `path`, for a .js file. */
function moduleType(path) {
  for (let dir = dirname(path);; dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      try {
        return JSON.parse(readFileSync(manifest, "utf8")).type ?? "commonjs";
      } catch {
        return "commonjs";
      }
    }
    if (dirname(dir) === dir) return "commonjs";
  }
}

/** `node --check` over `js`, written as a file with extension `as`. */
function nodeCheck(js, as) {
  const dir = mkdtempSync(join(tmpdir(), "mutate-parse-"));
  try {
    const file = join(dir, `check${as}`);
    writeFileSync(file, js, "utf8");
    const run = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (run.error) throw run.error;
    if (run.status === 0) return [];
    // node prints `file:line`, the source line, a caret, then the error.
    const line = run.stderr.match(new RegExp(`check\\${as}:(\\d+)`))?.[1];
    const message = run.stderr.match(/^(SyntaxError: .*)$/m)?.[1]
      ?? run.stderr.trim().split("\n").at(-1);
    return [line ? `line ${line}: ${message}` : message];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function scriptErrors(path, text, ext) {
  if (PLAIN.has(ext)) {
    const as = ext === ".js" ? (moduleType(path) === "module" ? ".mjs" : ".cjs") : ext;
    return nodeCheck(text, as);
  }
  const ts = load("typescript");
  const cjs = ext === ".cts";
  const out = ts.transpileModule(text, {
    fileName: basename(path),
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: cjs ? ts.ModuleKind.CommonJS : ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  if (out.diagnostics.length > 0) {
    const source = ts.createSourceFile(basename(path), text, ts.ScriptTarget.ESNext);
    return out.diagnostics.map((d) => {
      const message = ts.flattenDiagnosticMessageText(d.messageText, " ");
      if (d.start === undefined) return message;
      return `line ${source.getLineAndCharacterOfPosition(d.start).line + 1}: ${message}`;
    });
  }
  // Line numbers from here are the transpiled module's, which a type
  // annotation or two can shift; the message is what locates it.
  return nodeCheck(out.outputText, cjs ? ".cjs" : ".mjs").map((m) =>
    m.replace(/^line (\d+):/, "line $1 of the transpiled module:")
  );
}

function jsonc(path) {
  const name = basename(path).toLowerCase();
  return /^(tsconfig|jsconfig)(\..*)?\.json$/.test(name)
    || path.split(sep).includes(".vscode");
}

function jsonErrors(path, text) {
  if (jsonc(path)) {
    const { error } = load("typescript").parseConfigFileTextToJson(path, text);
    return error ? [load("typescript").flattenDiagnosticMessageText(error.messageText, " ")] : [];
  }
  try {
    JSON.parse(text);
    return [];
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  }
}

function jsonlErrors(text) {
  const found = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    try {
      JSON.parse(line);
    } catch (err) {
      found.push(`line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  return found;
}

function yamlErrors(text) {
  const { parseAllDocuments } = load("yaml");
  return parseAllDocuments(text).flatMap((doc) =>
    doc.errors.map((e) => (e.linePos ? `line ${e.linePos[0].line}: ${e.message}` : e.message))
  );
}

/**
 * The syntax errors in `text`, read as the kind of file `path` names: an
 * empty array when it parses, null for a kind not read.
 */
export function parseErrors(path, text) {
  const ext = extname(path).toLowerCase();
  if (TRANSPILED.has(ext) || PLAIN.has(ext)) return scriptErrors(path, text, ext);
  if (ext === ".json") return jsonErrors(path, text);
  if (ext === ".jsonl") return jsonlErrors(text);
  if (ext === ".yaml" || ext === ".yml") return yamlErrors(text);
  return null;
}
