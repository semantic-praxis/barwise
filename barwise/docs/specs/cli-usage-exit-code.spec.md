# A command line the CLI rejects exits 2, on every command

Status: Implemented (see Implementation notes)
Created: 2026-12-11
Last-updated: 2026-12-11
Tracking: barwise-o5y
Plan-reviewed: 78721d8e (code-review, pr-review)
Touches: barwise/packages/cli/src/cli.ts,
barwise/packages/cli/src/index.ts,
barwise/packages/cli/src/bundle-entry.ts,
barwise/packages/cli/src/commands/apiKeyFlag.ts,
barwise/packages/cli/src/commands/rename.ts,
barwise/packages/cli/CLAUDE.md,
barwise/packages/cli/tests/workspace/run.ts,
barwise/packages/cli/tests/commands/apiKeyFlag.test.ts,
barwise/packages/cli/tests/commands/import.test.ts,
barwise/packages/cli/tests/commands/releaseBundle.test.ts,
+barwise/packages/cli/tests/usageExitCode.test.ts,
barwise/docs/CLI.md,
barwise/docs/adr/keyless-model-access.md

In one sentence: when commander ends a run with a non-zero exit (an
unknown option, an option missing its value, a missing or extra
argument, an unknown command, a command group named with no subcommand,
or the `--api-key` refusal), `barwise` exits 2, "could not answer",
instead of 1.

## Principle

**A gate that cannot see its input must not print PASS**, and its
corollary in `docs/adr/gate-refusal-contract.md`: exit 0 pass, 1 a
finding, 2 could not answer, and a refusal never uses the finding code.
`barwise rename --check` and `barwise migrate --check` exit 1 when a file
would be rewritten, `barwise lineage status` exits 1 for a stale
artifact, and `import batch` exits 1 when a combination fails. Commander
exits 1 on a mistyped option, so `barwise migrate --check --bogus` in a
script reads as "a file would be rewritten": the finding code for a run
that read nothing. `rename` already checks a missing `--to` in its own
action for this reason, which covers one option of one command. The rule
belongs to the program, once, so no command can get it wrong.

## Scope

In scope:

- When commander would end the run with a non-zero exit, the CLI shall
  print what commander prints today and exit 2. That covers every parse
  error commander raises (`commander.unknownOption`,
  `commander.optionMissingArgument`, `commander.missingArgument`,
  `commander.missingMandatoryOptionValue`, `commander.excessArguments`,
  `commander.unknownCommand`, `commander.invalidArgument`,
  `commander.conflictingOption`), any it adds later, help shown as an
  error (`commander.help` with exit 1: bare `barwise`, a command group
  such as `barwise lineage` with no subcommand, `barwise help bogus`),
  and the one error a command raises through `command.error()`, the
  `--api-key` refusal. It holds on every command, however it was added,
  and on the root program.
- When commander exits 0 (`--help`, `--version`, `barwise help`), the
  CLI shall exit 0 as it does today.

Out of scope:

- Errors a command reports from its own action, such as an unknown
  `--format` value or `import --dialect`'s refusal. Each command's docs
  give those codes, and they are the command's to choose.

## Inventory

| Module                                     | Current state                                                                | Verdict                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| `cli/src/cli.ts` `createProgram`           | no exit override; commander calls `process.exit(1)`                          | installs the override on every command it built |
| `cli/src/index.ts`                         | `program.parse()`                                                            | `parseAsync`, and set the thrown exit code      |
| `cli/src/bundle-entry.ts`                  | `.then((program) => program.parse())`                                        | the same, as a promise chain with a `.catch`    |
| `cli/src/commands/apiKeyFlag.ts`           | `command.error(..., { exitCode: 1 })`, the only `.error()` call in `cli/src` | `exitCode: 2`                                   |
| `cli/src/commands/rename.ts`               | a comment says `--to` is checked in the action because commander exits 1     | the comment gives the reason that still holds   |
| `cli/tests/workspace/run.ts` `runCli`      | calls `exitOverride()` on the root after registration                        | drops the call; the program has one             |
| `cli/tests/commands/apiKeyFlag.test.ts`    | three cases expect 1                                                         | expect 2                                        |
| `cli/tests/commands/import.test.ts`        | expects 1 for `import batch` without `--model`                               | expects 2                                       |
| `cli/tests/commands/releaseBundle.test.ts` | runs the bundle; no rejected command line                                    | adds one, expecting 2                           |
| `docs/CLI.md`                              | `rename` says a commander rejection exits 1; three `--api-key` bullets say 1 | 2 in each; `migrate`'s exit codes gain the 2    |
| `docs/adr/keyless-model-access.md`         | "A script passing `--api-key` fails with exit 1"                             | exit 2                                          |

Why the tests read 1 today: `runCli` calls `exitOverride()` on the root
after registration, and commander copies an exit callback to a
subcommand only when `command()` creates it, so the override never
reaches one. A parse error in a subcommand under `runCli` calls
`process.exit`, which vitest turns into a throw with no exit code, and
`runCli` reads that as exit 1. That is why the tests above pass with 1,
and why the bug was measured on the built binary. A test can rely on
this without saying so, so the list above is the cli suite's own answer:
the suite is run with the override in place before the tests change,
and every failure is a test that read a rejected command line as exit 1.

`scripts/check-capability-matrix.mjs` imports `createProgram` from
`dist/cli.js` to read what each command registers. It never parses a
command line, so the override does not reach it.

`docs/adr/probes.json` rewrites `index.ts` by exact match on the line
`import { commandNameIn, createProgram } from "./cli.js";`. That line
stays byte-identical; `CommanderError` is imported on a line of its
own.

## Target architecture

```ts
// cli.ts, at the end of createProgram, once every command is registered.
// Walking the finished tree reaches a command added with addCommand(),
// which commander's own inheritance (command() only) would miss.
const usage = (err: CommanderError): never => {
  if (err.exitCode !== 0) err.exitCode = 2;
  throw err;
};
const all = (c: Command): Command[] => [c, ...c.commands.flatMap(all)];
for (const c of all(program)) c.exitOverride(usage);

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
  to 1, the finding code: the failure this spec removes.
- **Keep `commander.error` at its own code**, so the `--api-key`
  refusal stays 1 as documented. That refusal is a command line that
  could not be run, and on `import batch` 1 means "a combination
  failed". With no other `.error()` call in the CLI, a carve-out would
  exist for the one case that should not have it.
- **Install the callback before registering**, and let `command()`
  copy it. Shorter, but a command added with `addCommand()` would not
  inherit it, and nothing would fail.
- **Leave help shown as an error at 1.** `barwise lineage` with no
  subcommand would then exit 1, the code `lineage status` uses for a
  stale artifact.

## Workstreams (each independently shippable)

### 1. The override, the entries, the tests and the docs

One pull request: the walk in `createProgram`, `parseAsync` in both
entries, exit 2 in `apiKeyFlag.ts`, `rename.ts`'s comment, `runCli`
without its own override, the four expectations, a rejected command
line through the release bundle, `docs/CLI.md` and the ADR bullet.

Acceptance, through `runCli` unless named otherwise. Each of these
exits 2 with commander's message on stderr:

- `rename m.orm.yaml --bogus` and `migrate --check --bogus` (unknown
  option);
- `rename m.orm.yaml --object-type` (option missing its value);
- `validate` with no file (missing argument);
- `validate a.orm.yaml b.orm.yaml` (extra argument);
- `import batch <dir>` without `--model` (missing required option);
- `barwise bogus` (unknown command);
- `barwise lineage` with no subcommand (help shown as an error);
- `review m.orm.yaml --api-key K` (the refusal).

`--help` and `--version` exit 0. No command uses `.choices()`,
`argParser` or `.conflicts()` today, so `commander.invalidArgument` and
`commander.conflictingOption` cannot be raised and are covered by the
rule rather than a case. Every command `createProgram` builds carries
the callback, checked by walking `program.commands` and parsing each
with an unknown option. The built `dist/index.js` and the release
bundle, each run as a child process, exit 2 on
`migrate --check --bogus`, so both entries' catch is tested as it
ships. Removing the walk, or either entry's catch, fails a test.

The `dist/index.js` case is a subprocess on purpose: the entry's catch
cannot be reached through `runCli`. So it reads the built `dist`, and a
bare `npx vitest run` after a source edit tests a stale build (turbo's
`test` depends on `build`, so CI is fresh). The test's header says both,
as `bootRegistration.test.ts` does.

## API and migration impact

- No package export changes.
- A script that read exit 1 from a rejected `barwise` command line,
  `--api-key` included, now reads 2. That is the change asked for;
  `docs/CLI.md` and the ADR say so where they name the old code.
- `createProgram` has one other caller, `check-capability-matrix.mjs`,
  which never parses a command line.

## Open decisions (for review)

- **Which commander exits become 2.** Recommended: every non-zero exit,
  the `--api-key` refusal included, so a parse code commander adds later
  is covered and no refusal shares the finding code. The allow-list and
  carve-out alternatives are weighed above.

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

- No change to any command's own exit codes from its action.
- No change to commander's messages.

## Implementation notes

- Implemented as planned, in one pull request. Run with the override in
  place and the tests unchanged, the cli suite failed eight tests, all
  named in the Inventory: the seven `apiKeyFlag.test.ts` cases (three
  expectations, one of them inside a loop over the five declaring
  commands) and `import batch` without `--model`.
- `tests/usageExitCode.test.ts` holds the acceptance cases, the walk
  over every command the full program builds (each parsed alone with an
  unknown option, as the bin entry loads it), and `dist/index.js` as a
  child process. The bundle case is in `releaseBundle.test.ts`.
- Mutations, each caught: the walk cut to the root alone; every error
  passed through unchanged; every error sent to 2, help and version
  included; `index.ts`'s catch setting
  1; `bundle-entry.ts` without its catch. A comment-only control was not
  caught. `apiKeyFlag.ts`'s `exitCode: 2` back to 1 is not caught and
  cannot be: the walk maps every non-zero exit to 2. It stays 2 so the
  refusal reads as what it exits with.
- After code review: the override sets the exit code on commander's own
  error and rethrows it, rather than building a new one, so its stack and
  any `nestedError` survive. `runCli` reads help and version by their
  exit code, 0, not by their names, so a regression that sent them to 2
  fails the help test; that test could not fail before. Bare `barwise`
  and `barwise help bogus` have their own cases.
  `packages/cli/CLAUDE.md` states the three exit codes and the
  subprocess exception that `bootRegistration.test.ts`,
  `releaseBundle.test.ts` and the entry case share.
- Not changed here, filed as barwise-mtk: an uncaught error in a command still
  exits 1 through Node, and `import batch` exits 1 for a missing
  directory or one with no transcripts. Both are refusals on a command
  where 1 is a finding, and both are action-level, which Scope leaves out.
