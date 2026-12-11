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
has warned since the first occurrence that `until ! pgrep -f
"ci:local"; do sleep 10; done` waits on itself, and says in the same
paragraph that remembering it is not a countermeasure. The second came
with the warning written down, and the third on 2026-12-11, with the
warning in context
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
earlier harness versions supplied for every command. Later the same
day the same harness was seen doing both: `ps` showed one Bash call,
which launched `ci:local` in the background, running as `/bin/bash -c
... eval '<the command>'`, its text in argv, while a direct probe
before and after did not match itself. So which form a call gets is
not something a command can know. The guard cannot see the harness,
so it does not depend on it.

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
- When `pgrep` or `pkill` is the program a simple command runs, after
  any shell keywords (`!`, `{`, `until`, `while`, `if`, `elif`,
  `then`, `do`, `else`, `time`, `exec`, `command`, `nohup`),
  assignments, and the wrappers `timeout`, `env`, `sudo`, `nice`,
  `xargs`, `setsid` and `stdbuf` with their options, the hook shall judge it. A simple command
  ends at an unquoted `;`, `&`, `|`, `(`, `)`, backtick or newline,
  so the command inside `$(...)` is one.
- When a simple command runs `sh`, `bash`, `dash`, `zsh` or `ksh` with
  an option cluster holding `c` (`-c`, `-lc`, `-o pipefail -c`), the
  hook shall read the `-c` body as commands too, since that is where
  the self-match is certain, and shall judge the pattern against that
  body as well as the whole command, since the shell's arguments are
  the body with its quotes removed. A `$(...)` or backtick substitution
  inside double quotes runs as a command too, and shall be read. Any
  other quoted string is one word and shall not be read as commands: a
  commit message or a `--grep` that mentions `until ! pgrep -f x` is
  prose.
- When the command holds a heredoc, the hook shall not read its body,
  and shall read the lines after its delimiter (quoted, or tab-indented
  after `<<-`) as commands again. A here-string (`<<<`) is not a heredoc.
- When the pattern holds a shell expansion (`$x`, `${x}`, `$(...)`, a
  backtick), the hook shall let the command run, since the text does
  not show the value. When the pattern is not a valid JavaScript regular
  expression, the hook shall let it run: pgrep rejects those patterns
  too (`ci(local`, `*ci`, measured with procps-ng 4.0.4) and exits 2,
  which ends a wait. When the call has `-A` (`--ignore-ancestors`), the
  hook shall let it run, since the shell running pgrep is an ancestor.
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
three guards already registered for `Bash` in `.claude/settings.json`.
It reads the command the way a shell does, in four small parts:

1. `tokenize`: words with quotes resolved (single quotes literal,
   double quotes honouring the backslash escapes of `"`, `$`, a
   backslash and a backtick), each marked when it holds an expansion
   (`$x`, `${x}`, `$(`, a backtick); separators at an unquoted `;`,
   `&`, `|`, `(`, `)`, backtick and newline; a redirection's target
   dropped (`2>&1`, `> /dev/null`); a `#` at a word's start running to
   the end of the line; a backslash before a newline joining the lines.
2. `program`: a simple command's words from its program name on, past
   keywords, assignments and wrappers.
3. `parseCall`: a `pgrep` or `pkill` call read as getopt reads it, which
   permutes, so options may follow the pattern: option letters, long
   options, and the operands, honouring `--`, the options that take a
   value (attached or separate), and `pkill`'s `-SIGNAL`.
4. `scan`: for each simple command, recurse into a shell's `-c` body
   (to a depth of three), or judge a `pgrep` or `pkill` call: `-f` or
   `--full` present, `-x` and `-v` absent, a first operand with no
   expansion, and that operand, as a regex (case-insensitive under
   `-i`, with `.` crossing newlines as in ERE), matching the whole raw
   command or an enclosing `-c` body. Substitutions found inside double
   quotes are scanned the same way.

`tokenize` reads heredocs itself. The shared `withoutHeredocBodies` in
`scripts/lib/python-uv-rules.mjs` matches the `<<` of a here-string and
a `<<EOF` inside quotes, and blanked every later line.

## Alternatives considered

1. **Refuse every `pgrep -f` and `pkill -f`.** Simplest. It refuses
   the bracket form, which never matches itself, and a pattern built in
   a variable, which the text cannot judge.
2. **Refuse only inside a `-c` body.** Matches the harness's usual
   form. It misses the form CLAUDE.md records, which self-matched under
   an earlier harness and still can under this one (see the measurement
   above), so it misses a hang that does happen.
3. **Refuse when the pattern matches the text (chosen).** Stated
   plainly: for a literal pattern this is alternative 1, because a
   literal always matches the text that spells it. It differs only for
   the bracket form, anchors and escapes, and for expansions it cannot
   judge. So it does refuse a direct `until ! pgrep -f vitest` that
   would work under today's harness. That is accepted on two grounds:
   the harness puts the text in argv for some calls, and a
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
- **Prose.** A quoted string is one word, so prose is never read as
  commands, whatever it says, except a substitution inside double
  quotes, which the shell runs.
- **Missed forms.** A pattern built in a variable, a `pgrep` inside a
  script file the command runs, a shell fed its script by a heredoc
  (`bash <<EOF`), `env -S`, `flock` and `watch` (which never exits, so
  it is not a wait a session runs), and `$'...'` quoting are not seen.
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
  mid-sentence mention; a heredoc body; prose in a commit message,
  a multi-line message and inline code. 72 tests in all, each review
  finding among them. Unreadable input exits 1. Each
  refusal branch gets a mutation run with `scripts/mutate.mjs`.

## Non-goals

Fixing the harness. Whether the command text is in an argv is the
harness's choice; the guard is correct either way.

## Implementation notes

- The first build searched the raw text for `pgrep` after a separator,
  keyword or opening quote. Its implementation review found four ways
  that failed: it refused prose (a commit message whose words put
  `until` before `pgrep`, a line of a multi-line message, inline code
  in a description), it missed a `-c` body that ended in the pgrep
  inside a longer command, it took the last operand as the pattern
  though getopt lets options follow it (`pgrep -f "$NAME" -u root`
  read `root`), and it missed wrappers with option values. Each
  answer was another special case in the search, so the hook now reads
  the command as a shell does (Target architecture), and each failure
  is a test.
- The account of when the warning was written now agrees in all three
  places: CLAUDE.md said it was written after the first occurrence, and
  this spec and the hook's header said after the second.
- The parser's own review found seven more: `pkill -P 1234` read `-P`
  as a signal and `1234` as the pattern; the shared heredoc helper
  blanked the lines after a here-string; a process substitution lost its
  program name to a pending redirection target; `"$(pgrep ...)"` was
  not read; `setsid` and `stdbuf` were not wrappers; the literal
  fallback refused patterns pgrep itself rejects; and the pattern was
  matched only against the raw text, not the `-c` body the shell's
  arguments hold, and without ERE's newline-crossing `.`. Each is fixed
  and tested. An eighth, that `--logpidfile` takes a value, is not so:
  `pgrep --help` (procps-ng 4.0.4) lists `-L, --logpidfile` with none.
  Reading that help also found `-A`, which the hook now allows.
- Mutations (`scripts/mutate.mjs`), 33 of 33 caught on the first parser,
  one per branch of the four parts: quoting, escapes, expansions,
  separators, the file descriptor and target of a redirection, comments,
  each keyword class, assignments, wrapper values and operands, `--`,
  long and short option values, `pkill` signals, the `-c` cluster,
  `-o`, the recursion, `-x`, `-v`, `-i`, `--full`, heredocs, the
  `pkill` message, the literal fallback, a full program path, and
  unreadable input. Six of them first survived and got the tests that
  now catch them. After the second review, 17 more, one per new branch
  (nested and escaped parentheses, both kinds of quoted substitution,
  the separator clearing a redirection, heredoc skipping, quoted and
  tab-indented delimiters, the here-string, the signal rule, `setsid`,
  `stdbuf`, `-A`, the `s` flag, the compile failure, the `-c` body as
  a subject, the substitution scan), all caught; five first survived
  and got tests. A comment-only control was not caught.
- The hook runs in sessions that load the repository's
  `.claude/settings.json`. A session started outside the repository,
  as the one that wrote this was, does not load it, so the 2026-12-11
  form would not have been refused there either; the tests drive the
  hook directly.
