/**
 * Reading a `gh` command out of a Bash tool call, for the hooks that guard
 * one: merge-guard.mjs (a merge) and pr-open-guard.mjs (an opening).
 *
 * Moved here from merge-guard.mjs when the second hook arrived
 * (docs/specs/review-before-open.spec.md, Workstream 1), so the two read a
 * command the same way: a change here is a change to both. The parser is
 * what it was. `repoFromRemote` is not: it makes its own git call and
 * takes the directory whose `origin` is meant, which pr-open-guard passes
 * (the hook input's cwd) and merge-guard does not (the process's own; the
 * two were measured equal on 2026-11-24).
 *
 * What the parser does not see is part of its contract, because both
 * hooks pass a command in which it finds no `gh` call: a wrapper it does
 * not know (`timeout`, `env -C`), a compound command, and `gh` reached
 * through `eval`, `xargs`, a variable, an alias or a function. The list
 * itself is owned by pr-open-guard.test.mjs ("the stated limits"), which
 * runs each form; it is not restated here, so there is one copy to keep
 * true.
 *
 * A substitution, `$( )`, backticks or an unquoted `<( )` or `>( )`, is
 * read twice: as commands of its own, wherever it sits, and as part of the
 * word around it, where it stands as `SUBSTITUTION`, so the words after it
 * stay in the call. A placeholder and not its source text, because the
 * text can hold a `/` or a `?` that a hook's path pattern would misread.
 * Until barwise-hig (2026-12-11) a substitution ended the segment it sat
 * in: one inside double quotes hid its `gh` call, and one inside an
 * argument cut the call short. The parser can throw on a command nested
 * deeply enough to exhaust the stack; each hook refuses when it does.
 */
import { spawnSync } from "node:child_process";

/**
 * The command with heredoc bodies removed. A body is data for another
 * program, and read line by line it looks like commands: a markdown file
 * written with `cat <<EOF` that mentions `gh pr merge 5` blocked every such
 * call.
 */
function withoutHeredocBodies(command) {
  const out = [];
  let end = null;
  let dash = false;
  for (const line of command.split("\n")) {
    if (end !== null) {
      if ((dash ? line.replace(/^\t+/, "") : line) === end) end = null;
      continue;
    }
    out.push(line);
    const m = line.match(/<<(-?)\s*(['"]?)([A-Za-z_]\w*)\2/);
    if (m && !line.includes("<<<")) {
      dash = m[1] === "-";
      end = m[3];
    }
  }
  return out.join("\n");
}

/** What a substitution reads as inside a word. */
export const SUBSTITUTION = "$(...)";

/** Index of the backtick closing one opened before `from`, or -1. */
function backtickEnd(command, from) {
  for (let i = from; i < command.length; i++) {
    if (command[i] === "\\") i++;
    else if (command[i] === "`") return i;
  }
  return -1;
}

/**
 * Index of the `)` closing a `$(` opened just before `from`, or -1 when
 * the command ends first. Quotes inside start fresh, as the shell reads
 * them; a bare `(` must be closed first, a `case` pattern's `)` closes
 * nothing before its `esac`, and a comment runs to the end of its line.
 */
function substitutionEnd(command, from) {
  let depth = 0;
  let cases = 0;
  let quote = null;
  // A comment starts where a word does; a reserved word only where a
  // command does, so `echo case` opens no case.
  const starts = (i) => i === from || /[\s;&|()]/.test(command[i - 1]);
  const commandStarts = (i) => {
    const before = command.slice(from, i).trimEnd();
    return before === "" || /(?:[;&|({\n]|(?:^|\s)(?:then|do|else))$/.test(before);
  };
  const keyword = (i, k) =>
    commandStarts(i) && command.startsWith(k, i) && !/\w/.test(command[i + k.length] ?? "");
  for (let i = from; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === "\\") {
      i++;
      continue;
    }
    if (quote === null && c === "#" && starts(i)) {
      const nl = command.indexOf("\n", i);
      if (nl < 0) return -1;
      i = nl;
    } else if (quote === null && keyword(i, "case")) {
      cases++;
      i += 3;
    } else if (quote === null && keyword(i, "esac")) {
      cases = Math.max(0, cases - 1);
      i += 3;
    } else if (command.startsWith("$(", i) || c === "`") {
      const end = c === "`" ? backtickEnd(command, i + 1) : substitutionEnd(command, i + 2);
      if (end < 0) return -1;
      i = end;
    } else if (quote === '"') {
      if (c === '"') quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && cases === 0) {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** Words of a shell command, split into command segments at unquoted operators. */
function segments(command) {
  const out = [[]];
  const inner = [];
  let word = null;
  let quote = null;
  const flush = () => {
    if (word !== null) out.at(-1).push(word);
    word = null;
  };
  const cut = () => {
    flush();
    if (out.at(-1).length) out.push([]);
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else word += c;
    } else if (
      c === "`" || command.startsWith("$(", i)
      || (quote === null && /^[<>]\(/.test(command.slice(i, i + 2)))
    ) {
      // A substitution runs its own command, wherever it sits, and is part
      // of the word around it; an unclosed one runs to the end. In
      // backticks a backslash escapes `$`, a backtick and itself, and a
      // double quote too when the backticks sit in double quotes.
      const open = c === "`" ? i + 1 : i + 2;
      const end = c === "`" ? backtickEnd(command, open) : substitutionEnd(command, open);
      const stop = end < 0 ? command.length : end;
      const body = command.slice(open, stop);
      const escaped = quote === '"' ? /\\([$`\\"])/g : /\\([$`\\])/g;
      inner.push(...segments(c === "`" ? body.replace(escaped, "$1") : body));
      word = (word ?? "") + SUBSTITUTION;
      i = stop;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < command.length) word += command[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "\\" && i + 1 < command.length) {
      if (command[i + 1] === "\n") i++;
      else word = (word ?? "") + command[++i];
    } else if (c === "\n" || c === ";" || c === "&" || c === "|") cut();
    else if (/\s/.test(c)) flush();
    else word = (word ?? "") + c;
  }
  flush();
  return [...out, ...inner].filter((s) => s.length);
}

/** `gh` argument lists in a command, looking through env prefixes and `bash -c`. */
export function ghCalls(command, depth = 0) {
  const calls = [];
  for (const seg of segments(withoutHeredocBodies(command))) {
    let i = 0;
    while (
      i < seg.length && /^(?:\$\(|[({`])*(\w+=|env$|command$|exec$|nohup$|time$|sudo$)/.test(seg[i])
    ) {
      i++;
    }
    const head = seg[i]?.replace(/^(?:\$\(|[({`])+/, "");
    // A path to gh is gh; `xargs`, `eval` and `$GH` are known limits.
    if (head?.split("/").pop() === "gh") calls.push(seg.slice(i + 1));
    else if (/^(ba|z|da)?sh$/.test(head ?? "") && depth < 3) {
      const c = seg.indexOf("-c", i);
      if (c >= 0 && seg[c + 1]) calls.push(...ghCalls(seg[c + 1], depth + 1));
    }
  }
  return calls;
}

/** Flags whose next word is a value, not a subcommand or a positional. */
const VALUED = new Set([
  "-R",
  "--repo",
  "-X",
  "--method",
  "-f",
  "-F",
  "--field",
  "--raw-field",
  "--input",
  "-H",
  "--header",
  "-q",
  "--jq",
  "-t",
  "--template",
  "--hostname",
  "--cache",
  "-p",
  "--preview",
]);

/** The non-flag words of a gh argument list, with their indexes, skipping flag values. */
export function subcommand(args) {
  const words = [];
  const at = [];
  for (let i = 0; i < args.length; i++) {
    if (VALUED.has(args[i])) i++;
    else if (!args[i].startsWith("-")) {
      words.push(args[i]);
      at.push(i);
    }
  }
  return { words, at };
}

/** Value of a flag in any of `--flag v`, `--flag=v`, `-f v` forms. */
export function flagValue(args, names) {
  for (let i = 0; i < args.length; i++) {
    for (const n of names) {
      if (args[i] === n) return args[i + 1];
      if (n.startsWith("--") && args[i].startsWith(`${n}=`)) return args[i].slice(n.length + 1);
    }
  }
  return undefined;
}

/** `key=value` fields given to `gh api` with -f/-F/--field/--raw-field. */
export function apiFields(args) {
  const fields = {};
  for (let i = 0; i < args.length; i++) {
    if (!/^(-f|-F|--field|--raw-field)$/.test(args[i])) continue;
    const eq = (args[i + 1] ?? "").indexOf("=");
    if (eq > 0) fields[args[i + 1].slice(0, eq)] = args[i + 1].slice(eq + 1);
  }
  return fields;
}

/**
 * owner/repo from the `origin` remote's URL, including a proxy URL ending
 * in owner/repo; null when git cannot name the remote. `cwd` is the
 * directory whose `origin` is meant; absent, the process's own.
 */
export function repoFromRemote(cwd) {
  const r = spawnSync("git", ["remote", "get-url", "origin"], {
    encoding: "utf8",
    ...(cwd ? { cwd } : {}),
  });
  const url = r.error || r.status !== 0 ? undefined : r.stdout.trim();
  const m = url?.match(/([^/:]+)\/([^/]+?)(?:\.git)?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}
