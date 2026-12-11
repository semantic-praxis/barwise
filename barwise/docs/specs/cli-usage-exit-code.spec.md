# A command-line mistake commander rejects exits 2, on every command

Status: Draft -- no workstream implemented
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-o5y
Touches: barwise/packages/cli/src/cli.ts,
barwise/packages/cli/src/index.ts,
barwise/packages/cli/src/bundle-entry.ts,
barwise/packages/cli/tests/workspace/run.ts,
barwise/packages/cli/tests/commands/apiKeyFlag.test.ts,
barwise/packages/cli/tests/commands/import.test.ts,
barwise/packages/cli/tests/commands/releaseBundle.test.ts,
+barwise/packages/cli/tests/usageExitCode.test.ts,
barwise/docs/CLI.md,
barwise/docs/adr/keyless-model-access.md

In one sentence: when commander refuses the command line itself (an
unknown option, an option missing its value, a missing or extra
argument, an unknown command, a command group named with no
subcommand), `barwise` exits 2, "could not answer", instead of
commander's default 1.

## Principle

**A gate that cannot see its input must not print PASS**, and its
corollary in `docs/adr/gate-refusal-contract.md`: exit 0 pass, 1 a
finding, 2 could not answer, and a refusal never uses the finding code.
`barwise rename --check` and `barwise migrate --check` exit 1 when a file
would be rewritten, and `barwise lineage status` exits 1 for a stale
artifact. Commander exits 1 on a mistyped option, so
`barwise migrate --check --bogus` in a script reads as "a file would be
rewritten": the finding code for a run that read nothing. `rename`
already checks a missing `--to` in its own action for this reason, which
covers one option of one command. The rule belongs to the program, once,
so no command can get it wrong.

## Scope

In scope:

- When commander ends the run with a non-zero exit for any reason other
  than an error a command raised itself through `command.error()`
  (`commander.error`), the CLI shall print what commander prints today
  and exit 2. That covers every parse error commander raises
  (`commander.unknownOption`, `commander.optionMissingArgument`,
  `commander.missingArgument`, `commander.missingMandatoryOptionValue`,
  `commander.excessArguments`, `commander.unknownCommand`,
  `commander.invalidArgument`, `commander.conflictingOption`), any it
  adds later, and help shown as an error (`commander.help` with exit 1:
  bare `barwise`, a command group such as `barwise lineage` named with
  no subcommand, `barwise help bogus`). It holds on every command, a
  nested one included, and on the root program.
- When commander exits 0 (`--help`, `--version`, `barwise help`), or a
  command raises its own error through `command.error()`, the CLI shall
  exit with the code it exits with today.

Out of scope:

- Errors a command reports from its own action, such as an unknown
  `--format` value or `import --dialect`'s refusal. Each command's docs
  give those codes, and they are the command's to choose.
- The `--api-key` refusal on the five commands that declare the flag.
  It goes through `command.error()` with exit 1, which `docs/CLI.md`
  documents, and it keeps exit 1. On every other command `--api-key` is
  an unknown option, and a line commander rejects for another reason
  first never reaches the refusal; both now exit 2, and
  `docs/adr/keyless-model-access.md` says so.

## Inventory

| Module                                     | Current state                                                        | Verdict                                                         |
| ------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------- |
| `cli/src/cli.ts` `createProgram`           | no exit override; commander calls `process.exit(1)` on a parse error | installs the override before registering                        |
| `cli/src/index.ts`                         | `program.parse()`                                                    | `parseAsync`, and set the thrown exit code                      |
| `cli/src/bundle-entry.ts`                  | `.then((program) => program.parse())`                                | the same, as a promise chain with a `.catch`                    |
| `cli/tests/workspace/run.ts` `runCli`      | calls `exitOverride()` on the root after registration                | drops the call; the program has one                             |
| `cli/tests/commands/apiKeyFlag.test.ts`    | expects 1 for a missing required option                              | expects 2                                                       |
| `cli/tests/commands/import.test.ts`        | expects 1 for `import batch` without `--model`                       | expects 2                                                       |
| `cli/tests/commands/releaseBundle.test.ts` | runs the bundle; no parse error                                      | adds one, expecting 2                                           |
| `docs/CLI.md`, `rename` and `migrate`      | `rename` says a commander rejection exits 1; `migrate` says nothing  | both say 2                                                      |
| `docs/adr/keyless-model-access.md`         | "A script passing `--api-key` fails with exit 1", every case         | 1 on the declaring commands, 2 where commander rejects the line |

`runCli`'s override reaches only the root program. Commander copies an
exit callback to a subcommand when `command()` creates it, so the
override `runCli` adds after registration never reaches one. A parse
error in a subcommand under `runCli` today calls `process.exit`, which
vitest turns into a throw with no exit code, and `runCli` reads that as

1. That is why the two tests above pass with 1, and why the bug was
   measured on the built binary. A test can rely on this without saying
   so in its stderr assertions, so the list above is the cli suite's own
   answer: the suite is run with the override in place before the tests
   are changed, and every failure is a test that read a commander exit as
1. Two today.

`scripts/check-capability-matrix.mjs` imports `createProgram` from
`dist/cli.js` to read what each command registers. It never parses a
command line, so the override does not reach it.

`docs/adr/probes.json` rewrites `index.ts` by exact match on the line
`import { commandNameIn, createProgram } from "./cli.js";`. That line
stays byte-identical; `CommanderError` is imported on a line of its
own.

## Target architecture

```ts
// cli.ts, in createProgram, before any command registers: commander
// copies the callback to each subcommand it creates.
program.exitOverride((err) => {
  throw err.exitCode !== 0 && err.code !== "commander.error"
    ? new CommanderError(2, err.code, err.message)
    : err;
});

// index.ts (bundle-entry.ts the same, as a promise chain with .catch)
try {
  await program.parseAsync();
} catch (err) {
  if (!(err instanceof CommanderError)) throw err;
  process.exitCode = err.exitCode;
}
```

The callback throws rather than exits, so `runCli` and the binary read
the same exit code from the same error. A thrown error that is not
commander's is rethrown and ends the process as an unhandled rejection
does today.

## Alternatives considered

- **Exit from the callback** (`process.exit(2)`). The entries stay as
  they are, but under vitest `process.exit` throws an error with no exit
  code, which `runCli` reads as 1, so no test could see the fix.
- **Check each option in each action**, as `rename` does for `--to`.
  Change amplification: every option of every command, and a new one
  starts wrong. The issue's own design rejects it.
- **An allow-list of commander's parse codes.** This draft's first plan.
  A misspelled entry, or a parse code a later commander adds, falls back
  to 1, the finding code: the failure this spec removes. The rule chosen
  names the one non-zero code that is not a mistake in the command line,
  `commander.error`, so anything unknown reaches 2.
- **Leave help shown as an error at 1.** `barwise lineage` with no
  subcommand would then exit 1, the code `lineage status` uses for a
  stale artifact. It is a command line that could not be run, like the
  others.

## Workstreams (each independently shippable)

### 1. The override, the entries, the tests and the docs

One pull request: the callback in `createProgram`, `parseAsync` in both
entries, `runCli` without its own override, the two tests'
expectations, a parse error through the release bundle, the `rename`
and `migrate` paragraphs in `docs/CLI.md`, and the bullet in
`keyless-model-access.md`.

Acceptance, through `runCli` unless named otherwise. Each of these
exits 2 with commander's message on stderr:

- `rename m.orm.yaml --bogus` and `migrate --check --bogus` (unknown
  option);
- `rename m.orm.yaml --object-type` (option missing its value);
- `validate` with no file (missing argument);
- `validate a.orm.yaml b.orm.yaml` (extra argument);
- `import batch <dir>` without `--model` (missing required option);
- `barwise bogus` (unknown command);
- `barwise lineage` with no subcommand (help shown as an error).

`--help`, `--version` and the `--api-key` refusal on a declaring command
exit as before. No command uses `.choices()`, `argParser` or
`.conflicts()` today, so `commander.invalidArgument` and
`commander.conflictingOption` cannot be raised and are covered by the
rule rather than a case. The built `dist/index.js` and the release
bundle, each run as a child process, exit 2 on
`migrate --check --bogus`, so both entries' catch is tested as it ships.
Removing the override, or either entry's catch, fails a test.

## API and migration impact

- No package export changes.
- A script that read exit 1 from a mistyped `barwise` command line now
  reads 2. That is the change asked for; `docs/CLI.md` and the ADR say
  so where they name the old code.
- `createProgram` has one other caller, `check-capability-matrix.mjs`,
  which never parses a command line.

## Open decisions (for review)

- **Which commander exits become 2.** Recommended: every non-zero exit
  except `commander.error`, so a parse code commander adds later is
  covered and help shown as an error is a mistake like the rest. The
  allow-list and help-at-1 alternatives are weighed above.

## Risks and testing

- A test that relied on `runCli` reading a subcommand's parse error as
  1 changes to 2. The suite run with the override in place, before the
  tests change, finds every one (Inventory).
- `parseAsync` in the entries: commands already run async actions, which
  `parse()` left as floating promises. Awaiting them changes when the
  process may exit, not what it does.
- After the change: `npm run build`, the cli tests, and the trial lane,
  which runs the bundled binary.

## Non-goals

- No change to any command's own exit codes.
- No change to commander's messages.
