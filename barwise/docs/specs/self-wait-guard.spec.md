# A wait loop is refused when its pgrep pattern matches its own text

Status: Proposed
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-v1c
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
(barwise-v1c). The paragraph was right about itself.

**A reported negative names its positive control** (barwise-1043).
Measured before writing this: under the current Claude Code harness, a
loop the Bash tool runs directly does not match itself, because the
harness reads the command from an environment variable and evals it,
so the text is in no process's argv (zero iterations). The same loop
inside `sh -c '...'` ran to its cap of three. So the trap is real and
conditional: it needs the text in some argv, which a child shell
(`sh -c`, `bash -c`, `timeout 60 bash -c`, `nohup sh -c`) supplies, and
which earlier harness versions supplied for every command. The guard
cannot see the harness, so it does not depend on it.

## Scope

In scope:

- When a Bash command runs `pgrep` or `pkill` with `-f` (alone or in a
  cluster such as `-af`, or as `--full`) and the pattern, read as a
  regular expression, matches the command's own text, the hook shall
  exit 2 and print the pattern, why it matches itself, and three ways
  out: wait on the process id (`wait $pid`, `while kill -0 $pid`), poll
  a line the command writes to its log, or bracket one character
  (`[c]i:local`) so the pattern no longer matches its own spelling.
- The hook shall read the command at shell level and inside the
  argument of `sh -c`, `bash -c`, `dash -c` and `zsh -c`, since the
  second is where the self-match is certain. It shall not read quoted
  prose elsewhere (a commit message mentioning `pgrep -f`) or heredoc
  bodies, using the helpers `python-uv-guard` already uses.
- A pattern holding a shell expansion (`$x`, `${x}`, `$(...)`, a
  backtick) cannot be judged from the text, and the hook shall let it
  run. A pattern that is not a valid JavaScript regular expression is
  judged as a literal substring.
- When the hook cannot read its input, it shall exit 1 and say so, as
  `python-uv-guard` does: Claude Code shows exit 1 without blocking,
  and blocking every command on a harness change would be worse than
  missing one.
- The CLAUDE.md paragraph shall state the condition and name the hook.

Out of scope:

- `pidof`, `ps | grep` and `killall`: `pidof` matches program names, not
  arguments; `ps | grep x` matches its own `grep` and has the same
  bracket fix, but no occurrence of it is recorded.
- Commands in tracked scripts. A script's own text is not its argv, and
  no script in the repo waits this way (`git grep -n "pgrep"` on main
  finds only prose: the CLAUDE.md paragraph and a table row in
  `masked-exit-report.spec.md`).

## Target architecture

One file, `barwise/scripts/hooks/self-wait-guard.mjs`, beside the
three guards already registered for `Bash` in `.claude/settings.json`:

1. Read the hook's JSON from stdin; on failure, exit 1.
2. Collect the shell texts to scan: the command with heredoc bodies
   removed and quotes blanked (`withoutHeredocBodies`, `blankQuoted`,
   `logicalLines` and `commandSegments` from
   `scripts/lib/python-uv-rules.mjs`), plus, for each `sh|bash|dash|zsh
   -c` in command position, its quoted argument, scanned the same way.
3. In each command segment whose first word is `pgrep` or `pkill`, find
   `-f` or `--full`, then the pattern: the first operand that is not an
   option or an option's value (`-d -g -G -P -s -t -u -U -F --signal
   --pidfile --ns --nslist -r` take one).
4. Unquote the pattern from the raw text. Test it against the whole raw
   command. A match is a finding.

The helpers come from `python-uv-rules.mjs` as they are. They are
shell-text utilities in a module named for Python; moving them to a
`shell-text.mjs` would rename imports in two callers for no behaviour
change, so it is left as a note in the complexity log rather than done
here.

## Alternatives considered

1. **Refuse every `pgrep -f`.** Simplest, and wrong in the common case:
   under today's harness a direct loop works, and the bracket form never
   matches itself. A guard that refuses correct commands teaches
   `--no-verify`-style workarounds.
2. **Refuse only inside `sh -c` and its kin.** Matches today's harness
   exactly, and misses the form CLAUDE.md records, which self-matched
   under an earlier harness. The guard would be correct only as long as
   the harness does not change back.
3. **Refuse when the pattern matches the text (chosen).** It is the
   condition the failure needs, independent of the harness: if the text
   is anyone's argv, the pattern finds it. The cost is refusing a direct
   loop that would have worked today, with a one-character fix named in
   the message.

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
  `$`, `|`) mean the same in both; a pattern using a POSIX class such
  as `[[:alpha:]]` is still valid JavaScript (as a character class) and
  may be judged wrongly. A wrong judgment costs one refusal or one miss.
- **Missed forms.** A pattern built in a variable, a `pgrep` in a script
  file the command runs, and `xargs pgrep` are not seen.
- **Prose.** A commit message that mentions `pgrep -f "x"` in quotes is
  blanked and not read. A heredoc body is not read.
- Tests, driven as Claude Code drives the hook (JSON on stdin, verdict
  in the exit code): refused, the CLAUDE.md example, the 2026-12-11
  form inside `sh -c`, `pkill -f`, a cluster `-af`, `--full`, an option
  value before the pattern (`-u root`); allowed, the bracket form, a pid
  wait, `pgrep` without `-f`, a pattern in a variable, a commit message
  mentioning the trap, a heredoc body; unreadable input exits 1. Each
  refusal branch gets a mutation run with `scripts/mutate.mjs`.

## Non-goals

Fixing the harness. Whether the command text is in an argv is the
harness's choice; the guard is correct either way.

## Implementation notes

None yet.
