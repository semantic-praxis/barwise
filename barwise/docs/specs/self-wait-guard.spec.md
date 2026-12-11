# A wait loop is refused when its pgrep pattern matches its own text

Status: Implemented -- WS1
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-v1c
Plan-reviewed: 2fff0a50 (code-review, pr-review)
Touches: +barwise/scripts/hooks/self-wait-guard.mjs,
+barwise/scripts/tests/self-wait-guard.test.mjs,
barwise/scripts/tests/expected-counts.json,
.claude/settings.json,
CLAUDE.md

In one sentence: a `PreToolUse` hook on the Bash tool refuses a command
whose `pgrep -f` or `pkill -f` pattern would match the command's own
text, because wherever that text is some process's argument, the
command finds itself.

## Principle

**A finding is closed by a mechanism, not a document.** Root CLAUDE.md
has warned since the second occurrence that `until ! pgrep -f
"ci:local"; do sleep 10; done` waits on itself, and says in the same
paragraph that remembering it is not a countermeasure. The third
occurrence came on 2026-12-11, with the warning in context
(barwise-v1c). Its exact text was not kept: it was a `pgrep -f` wait on
a background gate run whose pattern the wait itself matched. The only
form recorded word for word is the CLAUDE.md example.

**A reported negative names its positive control** (barwise-1043).
Measured before writing this: under the current Claude Code harness, a
loop the Bash tool runs directly does not match itself, because the
harness reads the command from an environment variable and evals it,
so the text is in no process's argv (zero iterations). The same loop
inside `sh -c '...'` ran to its cap of three. So the trap is real and
conditional: it needs the text in some argv, which a child shell
(`sh -c`, `timeout 60 bash -c`, `nohup sh -c`) supplies, and which
earlier harness versions supplied for every command. The guard cannot
see the harness, so it does not depend on it.

## Scope

In scope:

- When a Bash command runs `pgrep` or `pkill` with `-f` (alone, in a
  cluster such as `-af`, or as `--full`), without `-x` or `-v`, and
  the pattern, read as a regular expression (case-insensitive under
  `-i`), matches the command's own text, the hook shall exit 2 and
  print the pattern and the ways out.
- When the hook refuses a `pgrep`, the message shall lead with waiting
  on the process id (`cmd & pid=$!; wait $pid`, or `while kill -0
  $pid`) or polling a line the command writes to its log, and offer
  bracketing one character (`[c]i:local`) only with its condition:
  the name must appear nowhere else in the command unbracketed. When it
  refuses a `pkill`, the message shall name killing by process id and
  the bracket form, since a `pkill` that matches itself ends the shell
  running it.
- When `pgrep` or `pkill` stands in command position at any depth the
  text shows (line start; after `;`, `&`, `|`, `(`, `{`, `!`, a
  backtick or `$(`; after `until`, `while`, `if`, `elif`, `then`,
  `do`, `else`, `time`, `exec`, `nohup`, `env`, `sudo`, `xargs`,
  `nice`, or `timeout` and its duration; or right after an opening
  quote, which is how a `bash -c '...'` or `bash -lc "..."` body
  begins), the hook shall judge it. A mention mid-sentence (`the pgrep
  -f trap`) is not in command position and shall not be judged.
- When the command holds a heredoc, the hook shall not read its body,
  using `withoutHeredocBodies` from `scripts/lib/python-uv-rules.mjs`.
- When the pattern holds a shell expansion (`$x`, `${x}`, `$(...)`, a
  backtick), the hook shall let the command run, since the text does
  not show the value. When the pattern is not a valid JavaScript regular
  expression, the hook shall judge it as a literal substring.
- When the hook cannot read its input, it shall exit 1 and say so, as
  `python-uv-guard` does: Claude Code shows exit 1 without blocking,
  and blocking every command on a harness change would be worse than
  missing one.
- When this lands, the CLAUDE.md paragraph shall state the condition
  (the text in some argv) and name the hook.

Out of scope:

- `pidof`, `ps | grep` and `killall`: `pidof` matches program names,
  not arguments; `ps | grep x` matches its own `grep` and has the same
  bracket fix, but no occurrence of it is recorded.
- Commands in tracked scripts. A script's own text is not its argv, and
  no script in the repo waits this way (`git grep -n "pgrep"` on main
  finds only prose: the CLAUDE.md paragraph and a table row in
  `masked-exit-report.spec.md`).

## Target architecture

One file, `barwise/scripts/hooks/self-wait-guard.mjs`, beside the
three guards already registered for `Bash` in `.claude/settings.json`:

1. Read the hook's JSON from stdin; on failure, exit 1.
2. Take the command, drop heredoc bodies, and join `\`-continued
   lines.
3. Find each `pgrep` or `pkill` in command position, by one regular
   expression over the raw text: the boundary list above, then the
   word. Raw text, not quote-blanked text, because the certain case is
   inside a `-c` body's quotes; the command-position rule is what keeps
   prose out instead.
4. Read the words after it up to an unquoted `;`, `&`, `|`, `)`, a
   newline or the quote that opened its context, honouring `\"` and
   `\'` as escaped quotes. Drop redirections (`>x`, `2>&1`, `> x`).
5. The flags are the words starting with `-`; the pattern is the last
   remaining word, with one layer of quotes (plain or escaped) removed.
   pgrep takes one pattern, after its options, so the last operand is it
   whatever options with values come before (`-u root`, `--uid root`,
   `--parent 1`).
6. Test the pattern against the whole raw command. A match is a finding.

## Alternatives considered

1. **Refuse every `pgrep -f` and `pkill -f`.** Simplest. It refuses
   the bracket form, which never matches itself, and a pattern built in
   a variable, which the text cannot judge.
2. **Refuse only inside a `-c` body.** Matches today's harness exactly.
   It misses the form CLAUDE.md records, which self-matched under an
   earlier harness, so the guard would be correct only as long as the
   harness does not change back.
3. **Refuse when the pattern matches the text (chosen).** Stated
   plainly: for a literal pattern this is alternative 1, because a
   literal always matches the text that spells it. It differs only for
   the bracket form, anchors and escapes, and for expansions it cannot
   judge. So it does refuse a direct `until ! pgrep -f vitest` that
   would work under today's harness. That is accepted on two grounds:
   the harness has put the text in argv before and may again, and a
   one-shot `pgrep -f x && echo running` that matches itself gives a
   wrong answer, not only a hang, wherever it does. The fix is one
   bracket or a pid.

## Workstreams (each independently shippable)

WS1 (single): the hook, its tests, its registration, and the CLAUDE.md
paragraph.

## Open decisions (for review)

- Which condition to refuse on: taken as alternative 3, the pattern
  matching the text, as the simpler structure that is correct under
  either harness. Alternative 2 is recorded so a reviewer who prefers
  fewer refusals can see what it costs.

## Risks and testing

- **ERE versus JavaScript regex.** pgrep uses POSIX extended regular
  expressions. The common patterns (literals, `.`, `*`, `[...]`, `^`,
  `$`, `|`) mean the same in both; a POSIX class such as
  `[[:alpha:]]` is still valid JavaScript and may be judged wrongly. A
  wrong judgment costs one refusal or one miss.
- **Prose.** A quoted string that starts with `pgrep -f` (`echo "pgrep
  -f x is wrong"`) is in command position by the quote rule and is
  refused. That trade buys the `-c` body; a commit message written
  with `-F` and a heredoc is never read.
- **Missed forms.** A pattern built in a variable, a `pgrep` inside a
  script file the command runs, and `$'...'` quoting are not seen.
- Tests, driven as Claude Code drives the hook (JSON on stdin, verdict
  in the exit code). Refused: the CLAUDE.md example; `while pgrep -f`;
  `x=$(pgrep -f y)`; `timeout 5 pgrep -f`; `sh -c '...'`; `timeout
  600 bash -lc '...'`; `nohup sh -c`; `bash -c "... \"ci:local\" ..."`
  with escaped quotes; `pkill -f`; a cluster `-af`; `--full`; an
  option value before the pattern (`-u root`, `--uid root`); `-if`
  with a pattern in another case; and a launch plus a bracketed wait
  (`npm run ci:local & until ! pgrep -f "[c]i:local"`), which the
  bracket cannot rescue. Allowed: the bracket form alone; a pid wait;
  `pgrep` without `-f`; `-xf` and `-vf`; a pattern in a variable; a
  mid-sentence mention; a heredoc body. Unreadable input exits 1. Each
  refusal branch gets a mutation run with `scripts/mutate.mjs`.

## Non-goals

Fixing the harness. Whether the command text is in an argv is the
harness's choice; the guard is correct either way.

## Implementation notes

- The first build missed `sh -c 'while pgrep -f x'`: a keyword had to
  follow whitespace, and there it follows the opening quote. A keyword or
  wrapper now has an edge of its own, which carries the quote too.
- Not in command position, so not judged: a wrapper with its own options
  (`nice -n 5 pgrep`, `env FOO=1 pgrep`) and a full path
  (`/usr/bin/pgrep`). No occurrence has used either.
- Mutations (`scripts/mutate.mjs`), each caught after the tests below
  were added for the first four: the expansion rule, `-i`, the quote
  that ends a `-c` body, a bare `>` taking its target, `-x`, `-v`,
  `-f` itself, escaped quotes, last operand versus first, the
  continuation join, heredoc bodies, the `pkill` message, unreadable
  input, the `while` keyword, the `timeout` duration, the quote edge,
  and the literal fallback for a pattern JavaScript cannot compile. A
  comment-only control was not caught.
- The hook runs in sessions that load the repository's
  `.claude/settings.json`. A session started outside the repository,
  as the one that wrote this was, does not load it, so the 2026-12-11
  form would not have been refused there either; the tests drive the
  hook directly.
