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
    "a launch plus a bracketed wait",
    `npm run ci:local > log & until ! pgrep -f "[c]i:local"; do sleep 10; done`,
    /\[c\]i:local/,
  ],
  // Not a valid JavaScript regex, so it is judged as a literal.
  [
    "a pattern JavaScript cannot compile",
    `until ! pgrep -f "ci(local"; do sleep 1; done`,
    /ci\(local/,
  ],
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
    "the bracket form with a spaced redirection",
    `until ! pgrep -f "[c]i:local" > /dev/null; do sleep 1; done`,
  ],
  ["a mid-sentence mention", `git log --grep "the pgrep -f trap"`],
  [
    "a heredoc body",
    `git commit -F - <<'EOF'\nuntil ! pgrep -f "ci:local"; do sleep 10; done\nEOF`,
  ],
  ["a word that only contains pgrep", `mypgrep -f x`],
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
