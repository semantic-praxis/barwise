/**
 * The self-wait guard refuses a pgrep or pkill whose pattern matches its
 * own command's text (self-wait-guard.spec.md). Driven as Claude Code
 * drives it: JSON on stdin, the verdict in the exit code.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks", "self-wait-guard.mjs");

function run(input) {
  const stdin = typeof input === "string" ? input : JSON.stringify(input);
  return spawnSync(process.execPath, [HOOK], { input: stdin, encoding: "utf8" });
}
const bash = (command) => run({ tool_name: "Bash", tool_input: { command } });

const REFUSED = [
  [
    "the CLAUDE.md example",
    `until ! pgrep -f "ci:local"; do sleep 10; done`,
    /pgrep -f "ci:local"/,
  ],
  ["a while loop", `while pgrep -f vitest >/dev/null; do sleep 5; done`, /"vitest"/],
  ["a substitution", `pids=$(pgrep -f "node.*vitest")`, /"node\.\*vitest"/],
  ["a timeout wrapper", `timeout 5 pgrep -f vitest`, /"vitest"/],
  ["an sh -c body", `sh -c 'until ! pgrep -f "ci:local"; do sleep 1; done'`, /"ci:local"/],
  [
    "a wrapped bash -lc body",
    `timeout 600 bash -lc 'until ! pgrep -f "ci:local"; do sleep 10; done'`,
    /"ci:local"/,
  ],
  ["a nohup sh -c body", `nohup sh -c 'while pgrep -f gates; do sleep 2; done' &`, /"gates"/],
  [
    "escaped quotes in a bash -c body",
    `bash -c "until ! pgrep -f \\"ci:local\\"; do sleep 5; done"`,
    /pgrep -f "ci:local"/,
  ],
  ["pkill", `pkill -f "ci:local"`, /kills the\n?\s*shell/],
  ["a cluster", `pgrep -af vitest`, /"vitest"/],
  ["--full", `pgrep --full vitest`, /"vitest"/],
  ["a short option value before the pattern", `pgrep -f -u root "ci:local"`, /"ci:local"/],
  ["a long option value before the pattern", `pgrep -f --uid root "ci:local"`, /"ci:local"/],
  // The bracket keeps the pattern from matching its own spelling, so only
  // the lower-case name later in the line can match, and only under -i.
  ["-i with the name in another case", `pgrep -if "[C]I:LOCAL"; echo ci:local`, /\[C\]I:LOCAL/],
  // The closing quote of a -c body ends the pattern; read past it, the
  // pattern would run on into `&& echo done` and match nothing.
  ["a -c body that ends at its quote", `bash -c 'pgrep -f gates' && echo done`, /"gates"/],
  [
    "a -c body that ends in the pgrep, inside a longer command",
    `timeout 60 bash -c 'npm run gates & sleep 1; pgrep -f gates' && echo up`,
    /"gates"/,
  ],
  ["an option after the pattern", `pgrep -f "ci:local" -u root`, /"ci:local"/],
  ["timeout with option values", `timeout -k 5 60 pgrep -f ci:local`, /"ci:local"/],
  ["sudo with an option value", `sudo -u build pgrep -f ci:local`, /"ci:local"/],
  ["a pattern after --", `while pgrep -f -- "-config prod"; do sleep 5; done`, /"-config prod"/],
  ["an assignment before the command", `FOO=1 pgrep -f ci:local`, /"ci:local"/],
  // -TSTP is a signal; read as options, its final P would take -f as a value.
  ["pkill with a signal", `pkill -TSTP -f ci:local`, /pkill -f "ci:local"/],
  ["a value attached to its option", `pgrep -uroot -f ci:local`, /"ci:local"/],
  [
    "a shell option with a value before -c",
    `bash -o pipefail -c 'pgrep -f ci:local'`,
    /"ci:local"/,
  ],
  ["a full path", `/usr/bin/pgrep -f ci:local`, /"ci:local"/],
  [
    "a launch plus a bracketed wait",
    `npm run ci:local > log & until ! pgrep -f "[c]i:local"; do sleep 10; done`,
    /\[c\]i:local/,
  ],
  // The shared heredoc helper read `<<<` as a heredoc and blanked the
  // lines after it.
  [
    "a loop after a here-string",
    `grep -q ok <<< "ok"\nuntil ! pgrep -f ci:local; do sleep 1; done`,
    /"ci:local"/,
  ],
  [
    "a loop after a quoted <<EOF",
    `git commit -m "show cat <<EOF usage"\nuntil ! pgrep -f ci:local; do sleep 1; done`,
    /"ci:local"/,
  ],
  // A redirection's pending target is cleared at the separator, so the
  // program name in a process substitution is not dropped.
  ["a process substitution", `diff <(pgrep -f ci:local) expected`, /"ci:local"/],
  [
    "a substitution in double quotes in a bash -c body",
    `bash -c 'while [ -n "$(pgrep -f ci:local)" ]; do sleep 10; done'`,
    /"ci:local"/,
  ],
  ["a setsid wrapper", `setsid pgrep -f vitest`, /"vitest"/],
  ["a stdbuf wrapper", `stdbuf -o L pgrep -f vitest`, /"vitest"/],
  ["a backtick substitution in double quotes", '[ -n "`pgrep -f ci:local`" ]', /"ci:local"/],
  // The substitution ends at its own parenthesis, not a nested one's or an
  // escaped one.
  [
    "a nested substitution in double quotes",
    `x="$(echo $(date); pgrep -f ci:local)"`,
    /"ci:local"/,
  ],
  ["an escaped parenthesis in a substitution", `x="$(echo \\); pgrep -f ci:local)"`, /"ci:local"/],
  // A heredoc ends at its delimiter, quoted or tab-indented, and the lines
  // after it are commands again.
  [
    "a loop after a quoted heredoc",
    `cat <<'EOF'\nbody\nEOF\nuntil ! pgrep -f ci:local; do sleep 1; done`,
    /"ci:local"/,
  ],
  [
    "a loop after a tab-stripped heredoc",
    `cat <<-EOF\n\tbody\n\tEOF\nuntil ! pgrep -f ci:local; do sleep 1; done`,
    /"ci:local"/,
  ],
  // ERE's . crosses a newline; JavaScript's does only under the s flag.
  [
    "a pattern whose . crosses a newline",
    `sh -c 'npm run gates\nsleep 1; pgrep -f "gates.sleep [1]"'`,
    /"gates\.sleep \[1\]"/,
  ],
  // The shell's argv is the body with \$ already read as $; the raw text
  // still has the backslash, so only the body matches.
  [
    "a pattern that matches only the de-quoted -c body",
    `bash -c "echo \\$HOME; pgrep -f 'o [$]HOME;'"`,
    /"o \[\$\]HOME;"/,
  ],
  ["pkill with a signal first", `pkill -9 -f vitest`, /"vitest"/],
  // Read as a cluster, -STOP's S would take the pattern as its value.
  ["pkill with a signal after -f", `pkill -f -STOP vitest`, /"vitest"/],
  ["a second line", `echo start\nuntil ! pgrep -f ci:local; do sleep 1; done`, /"ci:local"/],
  [
    "a continued line",
    `until ! pgrep \\\n  -f ci:local; do sleep 1; done`,
    /"ci:local"/,
  ],
];

for (const [name, command, reason] of REFUSED) {
  test(`refused: ${name}`, () => {
    const r = bash(command);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, reason);
  });
}

const ALLOWED = [
  ["the bracket form alone", `until ! pgrep -f "[c]i:local"; do sleep 10; done`],
  ["a pid wait", `npm run ci:local > log & pid=$!; wait $pid`],
  ["pgrep without -f", `pgrep node`],
  ["-x, which matches a whole command line", `pgrep -xf "node server.js"`],
  ["-v, which inverts", `pgrep -vf ci:local`],
  ["a pattern in a variable", `pgrep -f "$PATTERN"`],
  ["a pattern in a substitution", `pgrep -f "$(cat name)"`],
  // As a regex, a backtick substitution matches its own spelling, so only
  // the expansion rule lets it through.
  ["a pattern in a backtick substitution", 'pgrep -f "`cat name`"'],
  // A bare `>` takes its target with it; read as the pattern, /dev/null
  // would match the text and refuse the bracket form.
  [
    "the bracket form after a spaced redirection",
    `until ! pgrep > /dev/null -f "[c]i:local"; do sleep 1; done`,
  ],
  // A file descriptor belongs to its operator; read as a word, 2 would be
  // the pattern and match.
  ["the bracket form after 2>", `until ! pgrep 2>/dev/null -f "[c]i:local"; do sleep 1; done`],
  // As a regex the alternation matches the text; only the expansion rule,
  // for an unquoted $, lets it through.
  ["a pattern with an unquoted expansion", `pgrep -f 'ci:local|'$SUFFIX`],
  ["an escaped quote inside a quoted word", `echo "say \\"; pgrep -f see \\" when it hangs"`],
  ["a comment", `echo hi # x; pgrep -f ci:local`],
  // -e is not -c: the word is the name of a script to run.
  ["a shell run on a file", `sh -e 'pgrep -f ci:local'`],
  ["a mid-sentence mention", `git log --grep "the pgrep -f trap"`],
  ["a keyword before pgrep in prose", `git log --grep "wait until pgrep -f finishes"`],
  ["a commit message", `git commit -m "loop until pgrep -f exits"`],
  [
    "a line of a quoted message that starts with the loop",
    `git commit -m 'fix\n\nuntil ! pgrep -f ci:local hung'`,
  ],
  [
    "inline code in a single-quoted description",
    "node scripts/beads-crud.mjs create --description 'Hit `until ! pgrep -f \"ci:local\"` again'",
  ],
  ["a variable pattern before an option value", `pgrep -f "$NAME" -u root`],
  [
    "a heredoc body",
    `git commit -F - <<'EOF'\nuntil ! pgrep -f "ci:local"; do sleep 10; done\nEOF`,
  ],
  ["a word that only contains pgrep", `mypgrep -f x`],
  // pgrep rejects it too (exit 2), which ends the wait rather than holding it.
  ["a pattern JavaScript cannot compile", `until ! pgrep -f "ci(local"; do sleep 1; done`],
  // A single capital is an option with a value, not a signal; read as a
  // signal, its value became the pattern.
  ["pkill -P with the bracket form", `pkill -P 1234 -f "[c]i:local"`],
  ["pkill -U with the bracket form", `pkill -U root -f "[c]i:local"`],
  // -A leaves out the shell running pgrep.
  ["-A, which leaves out ancestors", `sh -c 'until ! pgrep -Af ci:local; do sleep 1; done'`],
  [
    "a tab-stripped heredoc body",
    `cat <<-EOF\n\tuntil ! pgrep -f "ci:local"; do sleep 10; done\n\tEOF`,
  ],
];

for (const [name, command] of ALLOWED) {
  test(`allowed: ${name}`, () => {
    const r = bash(command);
    assert.equal(r.status, 0, r.stderr);
  });
}

test("the pid-wait advice is offered for pgrep, and the bracket carries its condition", () => {
  const r = bash(`until ! pgrep -f ci:local; do sleep 1; done`);
  assert.match(r.stderr, /wait \$pid/);
  assert.match(r.stderr, /nowhere else/);
});

test("unreadable input exits 1 and says it did not check", () => {
  for (const input of ["not json", JSON.stringify({ tool_input: {} })]) {
    const r = run(input);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not checked/);
  }
});
