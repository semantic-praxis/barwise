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
+barwise/packages/cli/tests/usageExitCode.test.ts,
barwise/docs/CLI.md

In one sentence: when commander refuses the command line itself (an
unknown option, an option missing its value, a missing argument, an
unknown command), `barwise` exits 2, "could not answer", instead of
commander's default 1.

## Principle

**A gate that cannot see its input must not print PASS**, and its
corollary in `docs/adr/gate-refusal-contract.md`: exit 0 pass, 1 a
finding, 2 could not answer, and a refusal never uses the finding code.
`barwise rename --check` and `barwise migrate --check` exit 1 when a file
would be rewritten. Commander exits 1 on a mistyped option, so
`barwise migrate --check --bogus` in a script reads as "a file would be
rewritten": the finding code for a run that read nothing. `rename`
already checks a missing `--to` in its own action for this reason, which
covers one option of one command. The rule belongs to the program, once,
so no command can get it wrong.

## Scope

In scope:

- When commander rejects the command line with one of its parse errors
  (`commander.unknownOption`, `commander.optionMissingArgument`,
  `commander.missingArgument`, `commander.missingMandatoryOptionValue`,
  `commander.excessArguments`, `commander.unknownCommand`,
  `commander.invalidArgument`, `commander.conflictingOption`), the CLI
  shall print commander's message as it does today and exit 2, on every
  command and on the root program.
- When commander exits for help, `--version`, or an error a command
  raises itself through `command.error()` (`commander.help`,
  `commander.helpDisplayed`, `commander.version`, `commander.error`), the
  CLI shall exit with the code it exits with today.

Out of scope:

- Errors a command reports from its own action, such as an unknown
  `--format` value or `import --dialect`'s refusal. Each command's docs
  give those codes, and they are the command's to choose.
- The `--api-key` refusal. It goes through `command.error()` with exit
  1, which `docs/CLI.md` documents; it stays as it is.
- Bare `barwise` with no command, which prints the root help through
  `commander.help` and exits 1. It is help, not a parse error.

## Inventory

| Module                                  | Current state                                                        | Verdict                                    |
| --------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------ |
| `cli/src/cli.ts` `createProgram`        | no exit override; commander calls `process.exit(1)` on a parse error | installs the override before registering   |
| `cli/src/index.ts`, `bundle-entry.ts`   | `program.parse()`                                                    | `parseAsync`, and set the thrown exit code |
| `cli/tests/workspace/run.ts` `runCli`   | calls `exitOverride()` on the root after registration                | drops the call; the program has one        |
| `cli/tests/commands/apiKeyFlag.test.ts` | expects 1 for a missing required option                              | expects 2                                  |
| `docs/CLI.md`, the `rename` exit codes  | says a commander rejection exits 1, citing barwise-o5y               | says 2                                     |

`runCli`'s override reaches only the root program. Commander copies an
exit callback to a subcommand when the subcommand is created, so the
override `runCli` adds after registration never reaches one. A parse
error in a subcommand under `runCli` today calls `process.exit`, which
vitest turns into a throw that `runCli` reads as exit 1. That is why the
one test that hits this case passes with 1, and why the bug was measured
on the built binary.

## Target architecture

```ts
// cli.ts, in createProgram, before any command registers: commander
// copies the callback to each subcommand it creates.
program.exitOverride((err) => {
  throw USAGE_ERRORS.has(err.code)
    ? new CommanderError(2, err.code, err.message)
    : err;
});

// index.ts (and bundle-entry.ts, as a promise chain)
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
- **Map every non-zero commander exit to 2.** Simpler to state, but it
  would move the documented `--api-key` refusal and bare `barwise` from 1
  to 2. Those are a command's own refusal and help; the named parse codes
  are the ones that mean the command line could not be read.

## Workstreams (each independently shippable)

### 1. The override, the entries, the tests and the docs

One pull request: the callback in `createProgram`, `parseAsync` in both
entries, `runCli` without its own override, the `apiKeyFlag` test's
expectation, and the `rename` paragraph in `docs/CLI.md`.

Acceptance: through `runCli`, `rename m.orm.yaml --object-type` (a
missing value), `rename m.orm.yaml --bogus`, `migrate --check --bogus`
and `barwise bogus` exit 2 with commander's message on stderr;
`--help`, `--version` and the `--api-key` refusal exit as before. The
built `dist/index.js`, run as a child process, exits 2 on
`migrate --check --bogus`, so the entry's catch is tested as it ships.
Removing the override, or the entry's catch, fails a test.

## API and migration impact

- No package export changes. `USAGE_ERRORS` is local to `cli.ts`.
- A script that read exit 1 from a mistyped `barwise` command line now
  reads 2. That is the change asked for; `docs/CLI.md` says so where it
  names the old code.
- No other package calls `createProgram`.

## Open decisions (for review)

- **Which commander codes count as usage errors.** Recommended: the
  eight parse codes listed in Scope, and none of help, version or
  `commander.error`. The alternative, every non-zero exit, is weighed
  under Alternatives considered.

## Risks and testing

- A test that relied on `runCli` reading a subcommand's parse error as
  1 changes to 2. Only `apiKeyFlag.test.ts` does today
  (`grep -rn "required option\|unknown option" tests`).
- `parseAsync` in the entries: commands already run async actions, which
  `parse()` left as floating promises. Awaiting them changes when the
  process may exit, not what it does.
- After the change: `npm run build`, the cli tests, and the trial lane,
  which runs the bundled binary.

## Non-goals

- No change to any command's own exit codes.
- No change to commander's messages.
