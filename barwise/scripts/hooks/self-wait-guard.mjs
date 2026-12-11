#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook for the Bash tool: refuse a `pgrep -f` or
 * `pkill -f` whose pattern matches the command's own text
 * (docs/specs/self-wait-guard.spec.md, barwise-v1c).
 *
 * `until ! pgrep -f "ci:local"; do sleep 10; done` waits on itself
 * wherever the command text is some process's arguments: a `bash -c` or
 * `sh -c` body, or a harness that passes the command as an argument,
 * which earlier Claude Code versions did. Root CLAUDE.md warned about it
 * after the first occurrence, and the second and third came anyway, so
 * the warning is now this refusal.
 *
 * Measured on 2026-12-11: the current harness evals the command from an
 * environment variable, so a loop it runs directly does NOT match itself,
 * and the same loop inside `sh -c` does. The hook cannot see the harness,
 * so it refuses on the condition the failure needs -- the pattern matches
 * the text -- rather than on today's harness. For a literal pattern that
 * means every one (a literal matches the text that spells it); the
 * bracket form, `[c]i:local`, is the one-character way out.
 *
 * The command is read the way a shell reads it, not searched as text:
 * words with their quotes resolved, cut into simple commands at unquoted
 * separators, with keywords and wrappers stripped from the front. A
 * quoted string is one word, so prose in a commit message or a `--grep`
 * is never a command; the one quoted string read as commands is the body
 * of a shell's `-c`, where the self-match is certain. The first version
 * searched raw text for `pgrep` after a separator or a quote, and review
 * found it refusing commit messages and missing a `-c` body that ended in
 * the pgrep; a small parser has fewer special cases than that search.
 *
 * Exit codes are Claude Code's hook contract: 0 runs the command, 2 blocks
 * it and hands stderr to the agent, and 1 is shown to the user without
 * blocking -- this hook's "could not answer", as in python-uv-guard.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { withoutHeredocBodies } from "../lib/python-uv-rules.mjs";

/** A `$` and the character after it, when they start an expansion. */
const EXPANSION = /^\$[A-Za-z_{(0-9@*#?$!-]/;

/**
 * Words and separators, as a shell reads them. A word is `{ value,
 * expands }` with its quotes resolved; a separator is the string "|".
 * `(`, `)` and a backtick separate too, so the command in `$(...)` or
 * backticks is read as one (the `$` stays behind as an expansion). A redirection's target is dropped, and a `#` at a
 * word's start runs to the end of the line.
 */
export function tokenize(text) {
  const out = [];
  let value = "";
  let started = false;
  let expands = false;
  let dropNext = false;
  const end = () => {
    if (started && !dropNext) out.push({ value, expands });
    if (started) dropNext = false;
    value = "";
    started = false;
    expands = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      // A backslash before a newline joins the lines and adds nothing.
      if (text[i + 1] !== "\n") {
        value += text[i + 1] ?? "";
        started = true;
      }
      i++;
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1);
      const stop = close < 0 ? text.length : close;
      value += text.slice(i + 1, stop);
      i = stop;
      started = true;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === "\\" && /["\\$\x60]/.test(text[j + 1] ?? "")) j++;
        else if (EXPANSION.test(text.slice(j, j + 2)) || text[j] === "\x60") expands = true;
        value += text[j];
      }
      i = j;
      started = true;
    } else if (c === "$" && EXPANSION.test(text.slice(i, i + 2))) {
      value += c;
      expands = true;
      started = true;
    } else if (/[;&|()\n\x60]/.test(c)) {
      end();
      out.push("|");
    } else if (c === "<" || c === ">") {
      // A file descriptor before the operator (`2>`) is part of it.
      if (/^\d+$/.test(value)) started = false;
      end();
      while (/[<>&|]/.test(text[i + 1] ?? "")) i++;
      dropNext = true;
    } else if (c === "#" && !started) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (c === " " || c === "\t") {
      end();
    } else {
      value += c;
      started = true;
    }
  }
  end();
  return out;
}

/** Simple commands: the runs of words between separators. */
function commands(tokens) {
  const out = [[]];
  for (const t of tokens) {
    if (t === "|") out.push([]);
    else out.at(-1).push(t);
  }
  return out.filter((c) => c.length > 0);
}

/** Words before a command that run it: shell keywords and plain prefixes. */
const KEYWORDS = new Set([
  "!",
  "{",
  "until",
  "while",
  "if",
  "elif",
  "then",
  "do",
  "else",
  "time",
  "exec",
  "command",
  "nohup",
]);

/** Wrappers that run their argument: options that take a value, and operands before it. */
const WRAPPERS = {
  timeout: { values: ["-s", "--signal", "-k", "--kill-after"], operands: 1 },
  env: { values: ["-u", "--unset", "-C", "--chdir", "-S", "--split-string"], operands: 0 },
  sudo: { values: ["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-T", "-U"], operands: 0 },
  nice: { values: ["-n", "--adjustment"], operands: 0 },
  xargs: { values: ["-a", "-d", "-E", "-I", "-L", "-n", "-P", "-s"], operands: 0 },
};

/** A command's words from its program name on, past keywords, assignments and wrappers. */
function program(words) {
  let i = 0;
  for (;;) {
    const w = words[i]?.value;
    if (w === undefined) return [];
    if (KEYWORDS.has(w) || /^[A-Za-z_]\w*=/.test(w)) {
      i++;
      continue;
    }
    const wrapper = WRAPPERS[w];
    if (!wrapper) return words.slice(i);
    i++;
    while (words[i]?.value.startsWith("-") || (w === "env" && /^\w+=/.test(words[i]?.value))) {
      i += wrapper.values.includes(words[i].value) ? 2 : 1;
    }
    i += wrapper.operands;
  }
}

/** pgrep and pkill options that take a value (procps-ng). */
const SHORT_VALUE = new Set(["d", "g", "G", "P", "s", "t", "u", "U", "F", "r", "O", "q"]);
const LONG_VALUE = new Set([
  "--delimiter",
  "--pgroup",
  "--group",
  "--parent",
  "--session",
  "--terminal",
  "--euid",
  "--uid",
  "--pidfile",
  "--runstates",
  "--older",
  "--signal",
  "--ns",
  "--nslist",
  "--cgroup",
  "--env",
  "--queue",
]);

/**
 * A pgrep or pkill call read as getopt reads it, which permutes: options
 * may come before or after the pattern. Returns `{ letters, long,
 * operands }`.
 */
export function parseCall(tool, args) {
  const letters = new Set();
  const long = new Set();
  const operands = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i].value;
    if (a === "--") {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const name = a.split("=")[0];
      long.add(name);
      if (LONG_VALUE.has(name) && !a.includes("=")) i++;
    } else if (a.startsWith("-") && a.length > 1) {
      // pkill takes a signal as -9, -TERM or -SIGKILL.
      if (tool === "pkill" && /^-(\d+|[A-Z]+)$/.test(a)) continue;
      for (let k = 1; k < a.length; k++) {
        letters.add(a[k]);
        if (SHORT_VALUE.has(a[k])) {
          if (k === a.length - 1) i++;
          break;
        }
      }
    } else {
      operands.push(args[i]);
    }
  }
  return { letters, long, operands };
}

/** The shells whose `-c` body is read as commands. */
const SHELLS = new Set(["sh", "bash", "dash", "zsh", "ksh"]);

/** The `-c` body of a shell call's arguments, or null. */
function commandBody(args) {
  let hasC = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i].value;
    if (/^[-+][oO]$/.test(a)) i++;
    else if (/^[-+][A-Za-z]+$/.test(a)) hasC ||= a[0] === "-" && a.includes("c");
    else if (!a.startsWith("--")) return hasC ? a : null;
  }
  return null;
}

/** Whether `pattern` (an ERE, read as a JavaScript regex) matches `text`. */
function matches(pattern, text, ignoreCase) {
  try {
    return new RegExp(pattern, ignoreCase ? "i" : "").test(text);
  } catch {
    return ignoreCase
      ? text.toLowerCase().includes(pattern.toLowerCase())
      : text.includes(pattern);
  }
}

/** Adds to `out` each self-matching call in `text`, judged against `whole`. */
function scan(text, whole, out, depth) {
  for (const words of commands(tokenize(text))) {
    const [name, ...args] = program(words);
    const tool = name?.value.split("/").at(-1);
    if (SHELLS.has(tool) && depth < 3) {
      const body = commandBody(args);
      if (body !== null) scan(body, whole, out, depth + 1);
      continue;
    }
    if (tool !== "pgrep" && tool !== "pkill") continue;
    const { letters, long, operands } = parseCall(tool, args);
    const pattern = operands[0];
    if (!(letters.has("f") || long.has("--full")) || pattern === undefined) continue;
    if (letters.has("x") || long.has("--exact")) continue;
    if (letters.has("v") || long.has("--inverse")) continue;
    if (pattern.expands) continue;
    const ignoreCase = letters.has("i") || long.has("--ignore-case");
    if (matches(pattern.value, whole, ignoreCase)) out.push({ tool, pattern: pattern.value });
  }
}

/** Each self-matching pgrep or pkill in a command: `{ tool, pattern }`. */
export function selfMatches(command) {
  const out = [];
  scan(withoutHeredocBodies(command), command, out, 0);
  return out;
}

const BRACKET =
  "bracket one character (`[c]i:local`), but only when the name appears nowhere else\n"
  + "    in this command unbracketed; a launch in the same command still matches it.";

function message({ tool, pattern }) {
  const head = `\`${tool} -f "${pattern}"\` matches this command's own text.`;
  const where = " Wherever that text is a process's arguments (a `bash -c`\n"
    + "  body, or a harness that passes the command as an argument),";
  if (tool === "pkill") {
    return `${head}${where} it kills the\n`
      + "  shell running it. Ways out:\n"
      + "  - kill by process id: `kill $pid`, with the id from `$!` when you started it;\n"
      + `  - ${BRACKET}`;
  }
  return `${head}${where} it finds itself:\n`
    + "  a wait never ends and a check always says the process is running. Ways out:\n"
    + "  - start the job and wait on its id: `job & pid=$!; wait $pid`, or\n"
    + "    `while kill -0 $pid 2>/dev/null; do sleep 10; done`;\n"
    + '  - poll a line the job writes when it ends: `(job; echo "exit $?" >> log) &`,\n'
    + '    then `until grep -q "^exit" log; do sleep 10; done`;\n'
    + `  - ${BRACKET}`;
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    // Falls through to the not-checked exit below.
  }
  const command = input?.tool_input?.command;
  if (typeof command !== "string") {
    console.error("self-wait-guard: could not read tool_input.command from stdin; not checked.");
    process.exit(1);
  }
  const found = selfMatches(command);
  if (found.length === 0) process.exit(0);
  console.error(`self-wait-guard: refused.\n${found.map(message).join("\n")}`);
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
