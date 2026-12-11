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
 * after the second occurrence and the third came anyway, so the warning
 * is now this refusal.
 *
 * Measured on 2026-12-11: the current harness evals the command from an
 * environment variable, so a loop it runs directly does NOT match itself,
 * and the same loop inside `sh -c` does. The hook cannot see the harness,
 * so it refuses on the condition the failure needs -- the pattern matches
 * the text -- rather than on today's harness. For a literal pattern that
 * means every one (a literal matches the text that spells it); the
 * bracket form, `[c]i:local`, is the one-character way out.
 *
 * Commands are read as raw text, not quote-blanked like python-uv-guard,
 * because the certain case is inside a `-c` body's quotes. What keeps
 * prose out instead is command position: `pgrep` must follow a separator,
 * a keyword, a wrapper or an opening quote, so "the pgrep -f trap" in a
 * sentence is not judged.
 *
 * Exit codes are Claude Code's hook contract: 0 runs the command, 2 blocks
 * it and hands stderr to the agent, and 1 is shown to the user without
 * blocking -- this hook's "could not answer", as in python-uv-guard.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { withoutHeredocBodies } from "../lib/python-uv-rules.mjs";

/**
 * What may stand right before a command: a line start, a separator, a
 * subshell or group opener, `!`, a substitution, a keyword that takes a
 * command, a wrapper, `timeout` and its duration, or an opening quote (a
 * `bash -c '...'` body). The keyword or wrapper has an edge of its own,
 * so `'while pgrep` is seen. Groups 1 and 2 are the opening quote,
 * when there is one, and group 3 the tool.
 */
const EDGE = String.raw`(?:^|[;&|({!\x60]|\$\(|(['"]))`;
/** The same, and whitespace, before a keyword or wrapper; group 2 is the quote. */
const WORD_EDGE = String.raw`(?:^|\s|[;&|({!\x60]|\$\(|(['"]))`;
const WORDS = String.raw`(?:until|while|if|elif|then|do|else|time|exec|nohup|env|sudo|xargs|nice|`
  + String.raw`timeout(?:\s+-\S+)*\s+\S+)`;
const BEFORE = String.raw`(?:${EDGE}|${WORD_EDGE}[ \t]*${WORDS}\s)`;
const CALL = new RegExp(String.raw`${BEFORE}[ \t]*(pgrep|pkill)(?=\s)`, "gm");

/** A shell expansion: the text does not show the value. */
const EXPANSION = /\$[A-Za-z_{(]|\x60/;

/**
 * The words after a pgrep or pkill, up to the end of its command. `\"`
 * and `\'` count as quotes, since inside a `bash -c "..."` body they are
 * the inner shell's quotes. A bare `opener` ends the body it opened.
 */
export function wordsAfter(text, start, opener) {
  const words = [];
  let cur = "";
  let inWord = false;
  let quote = null;
  for (let i = start; i < text.length; i++) {
    let c = text[i];
    let escaped = false;
    if (c === "\\" && (text[i + 1] === '"' || text[i + 1] === "'")) {
      c = text[++i];
      escaped = true;
    }
    if (quote) {
      if (c === quote.ch && escaped === quote.escaped) quote = null;
      else cur += c;
      continue;
    }
    if (!escaped && c === opener) break;
    if (c === '"' || c === "'") {
      quote = { ch: c, escaped };
      inWord = true;
      continue;
    }
    if (/[;&|)\n\x60]/.test(c)) break;
    if (/\s/.test(c)) {
      if (inWord) words.push(cur);
      cur = "";
      inWord = false;
      continue;
    }
    cur += c;
    inWord = true;
  }
  if (inWord) words.push(cur);
  return words;
}

/** Words with redirections removed: `>x`, `2>`, and a bare `>` with its target. */
function withoutRedirections(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    if (/^\d*(?:>>?|<)$/.test(words[i])) i++;
    else if (!/^\d*(?:>>?|<)/.test(words[i])) out.push(words[i]);
  }
  return out;
}

/** A short-option cluster holding `letter`, or the long form. */
const hasOption = (flags, letter, long) =>
  flags.some((f) => f === long || new RegExp(String.raw`^-[a-zA-Z]*${letter}[a-zA-Z]*$`).test(f));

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

/** Each self-matching pgrep or pkill in a command: `{ tool, pattern }`. */
export function selfMatches(command) {
  const text = withoutHeredocBodies(command).replace(/\\\n/g, " ");
  const out = [];
  for (const m of text.matchAll(CALL)) {
    const tool = m[3];
    const words = withoutRedirections(wordsAfter(text, m.index + m[0].length, m[1] ?? m[2]));
    const flags = words.filter((w) => /^-./.test(w));
    const pattern = words.filter((w) => !/^-./.test(w)).at(-1);
    if (!hasOption(flags, "f", "--full") || pattern === undefined) continue;
    if (hasOption(flags, "x", "--exact") || hasOption(flags, "v", "--inverse")) continue;
    if (EXPANSION.test(pattern)) continue;
    const ignoreCase = hasOption(flags, "i", "--ignore-case");
    if (matches(pattern, command, ignoreCase)) out.push({ tool, pattern });
  }
  return out;
}

const BRACKET =
  "bracket one character (`[c]i:local`), but only when the name appears nowhere else\n"
  + "    in this command unbracketed; a launch in the same command still matches it.";

function message({ tool, pattern }) {
  const head = `\`${tool} -f "${pattern}"\` matches this command's own text.`;
  if (tool === "pkill") {
    return `${head} Wherever that text is a process's arguments (a \`bash -c\`\n`
      + "  body, or a harness that passes the command as an argument), it kills the\n"
      + "  shell running it. Ways out:\n"
      + "  - kill by process id: `kill $pid`, with the id from `$!` when you started it;\n"
      + `  - ${BRACKET}`;
  }
  return `${head} Wherever that text is a process's arguments (a \`bash -c\`\n`
    + "  body, or a harness that passes the command as an argument), it finds itself:\n"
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
    // Falls through to the refusal below.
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
