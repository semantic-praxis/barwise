/**
 * The per-change review a CLI merge runs before it writes, like
 * `git add -p` (docs/specs/import-merge-review.spec.md).
 *
 * One module for every command that merges onto an existing model, so
 * `import transcript`, `merge` and the format importers cannot disagree
 * about what `--yes`, a quit or a refusal means. The walk reads and
 * writes only through `ReviewIo`; `terminalIo` binds it to stdin and
 * stderr, and tests pass a scripted one.
 *
 * What it never does: apply a removal the user did not see. `a` applies
 * every remaining addition and modification and still asks about each
 * removal, and `--yes` answers every change with its default, which for
 * a removal is no. A script that wants an exact replacement deletes the
 * file first (the spec's fourth open decision).
 */

import type { Diagnostic, OrmModel } from "@barwise/core";
import {
  type BreakingLevel,
  deltaLabel,
  mergeAndValidate,
  type ModelDelta,
  type ModelDiffResult,
  reviewOrder,
} from "@barwise/core/diff";
import { createInterface, type Interface } from "node:readline";

/** Where the review reads answers and writes what it shows. */
export interface ReviewIo {
  /** Both stdin and stderr are terminals, so a person can answer. */
  readonly interactive: boolean;
  /** `--yes`: answer every change with its default, without asking. */
  readonly assumeYes: boolean;
  /** Ask one question; undefined when input has ended (Ctrl-D). */
  ask(prompt: string): Promise<string | undefined>;
  /** Show text. It goes to stderr, so stdout stays the model. */
  say(text: string): void;
}

export type MergeOutcome =
  /** The accepted changes merged into a valid model, ready to write. */
  | { readonly kind: "merged"; readonly model: OrmModel; readonly applied: number; }
  /** Nothing to write: no change was found, or every change was skipped. */
  | { readonly kind: "unchanged"; readonly reason: "no-changes" | "all-skipped"; }
  /** The user quit. Nothing is written, and that is not an error. */
  | { readonly kind: "quit"; }
  /**
   * Nothing is written, and the command fails: 2 when no one could be
   * asked and `--yes` was absent, 1 when the accepted changes did not
   * merge into a valid model (under `--yes`, or when the user declined
   * to review again after seeing why).
   */
  | {
    readonly kind: "refused";
    readonly exitCode: 1 | 2;
    readonly reason: string;
    /** For exit 1: the merge's own diagnostics, for a command that reports them. */
    readonly diagnostics?: readonly Diagnostic[];
  };

/** The answer Enter gives: yes for an addition or modification, no for a removal. */
export function defaultAnswer(delta: ModelDelta): boolean {
  return delta.kind !== "removed";
}

/** The message a run with no terminal and no `--yes` refuses with. */
export function noTerminalReason(target: string): string {
  // Worded for both callers: an import merges into its target, and
  // `barwise merge` merges onto its base but writes elsewhere.
  return `merging onto ${target} asks about `
    + "each change, which needs a terminal. Pass --yes to apply the default answers "
    + "(additions and modifications applied, removals skipped).";
}

const HELP = [
  "y - apply this change",
  "n - skip this change",
  "a - apply this change and every remaining addition and modification",
  "    (each remaining removal is still asked about)",
  "d - skip this change and every remaining one",
  "q - quit; write nothing",
  "? - print this help",
  "Enter takes the default, shown as the capital letter.",
].join("\n") + "\n";

const LEVEL_WIDTH = Math.max(
  ...(["breaking", "caution", "safe"] as BreakingLevel[]).map((l) => l.length),
);
const KIND_WIDTH = "modified".length;

/**
 * Walk the diff's changes, ask about each, and merge what was accepted.
 * `target` names the existing model in messages.
 */
export async function reviewMerge(
  existing: OrmModel,
  incoming: OrmModel,
  diff: ModelDiffResult,
  io: ReviewIo,
  target: string,
): Promise<MergeOutcome> {
  const order = reviewOrder(diff);
  if (!diff.hasChanges || order.length === 0) {
    return { kind: "unchanged", reason: "no-changes" };
  }

  if (io.assumeYes) {
    const accepted = new Set(order.filter((i) => defaultAnswer(diff.deltas[i]!)));
    const result = mergeAccepted(existing, incoming, diff, accepted, target);
    return result.kind === "failed"
      ? { kind: "refused", exitCode: 1, reason: result.reason, diagnostics: result.diagnostics }
      : result;
  }
  if (!io.interactive) {
    return { kind: "refused", exitCode: 2, reason: noTerminalReason(target) };
  }

  const notes = synonymNotes(diff);
  let defaults = new Map(order.map((i) => [i, defaultAnswer(diff.deltas[i]!)]));
  for (;;) {
    const accepted = await walk(diff, order, defaults, notes, io);
    if (accepted === "quit") return { kind: "quit" };

    io.say(
      `Accepted ${accepted.size} of ${order.length} change(s); skipped ${
        order.length - accepted.size
      }.\n`,
    );
    const result = mergeAccepted(existing, incoming, diff, accepted, target);
    if (result.kind !== "failed") return result;

    // Never write an invalid model: show why, and offer the walk again
    // with this pass's answers as the defaults.
    io.say(`${result.reason[0]!.toUpperCase()}${result.reason.slice(1)}.\n`);
    const reply = await io.ask("Review again or quit [r,Q]? ");
    // Declining is not a plain quit: the run ends on a failed merge, and a
    // script running this must be able to tell it from a clean one.
    if (reply?.trim().toLowerCase() !== "r") {
      return {
        kind: "refused",
        exitCode: 1,
        reason: result.reason,
        diagnostics: result.diagnostics,
      };
    }
    defaults = new Map(order.map((i) => [i, accepted.has(i)]));
  }
}

/** One pass over the changes; the accepted indices, or "quit". */
async function walk(
  diff: ModelDiffResult,
  order: readonly number[],
  defaults: ReadonlyMap<number, boolean>,
  notes: ReadonlyMap<number, string[]>,
  io: ReviewIo,
): Promise<Set<number> | "quit"> {
  const accepted = new Set<number>();
  let rest: "apply" | "skip" | undefined;

  for (let position = 0; position < order.length; position++) {
    const index = order[position]!;
    const delta = diff.deltas[index]!;

    if (rest === "skip") continue;
    if (rest === "apply" && delta.kind !== "removed") {
      accepted.add(index);
      continue;
    }

    io.say(describe(delta, position, order.length, notes.get(index) ?? []));
    const yes = defaults.get(index) ?? defaultAnswer(delta);
    const keys = `[${yes ? "Y,n" : "y,N"},a,d,q,?]`;

    for (;;) {
      const reply = await io.ask(`Apply this change ${keys}? `);
      if (reply === undefined) return "quit";
      const key = reply.trim().toLowerCase();
      if (key === "") {
        if (yes) accepted.add(index);
      } else if (key === "y") {
        accepted.add(index);
      } else if (key === "n") {
        // Skipped.
      } else if (key === "a") {
        accepted.add(index);
        rest = "apply";
      } else if (key === "d") {
        rest = "skip";
      } else if (key === "q") {
        return "quit";
      } else {
        io.say(HELP);
        continue;
      }
      break;
    }
  }
  return accepted;
}

/** Merge the accepted set, or say why it does not give a valid model. */
function mergeAccepted(
  existing: OrmModel,
  incoming: OrmModel,
  diff: ModelDiffResult,
  accepted: ReadonlySet<number>,
  target: string,
):
  | Extract<MergeOutcome, { kind: "merged" | "unchanged"; }>
  | {
    readonly kind: "failed";
    readonly reason: string;
    readonly diagnostics: readonly Diagnostic[];
  }
{
  if (accepted.size === 0) return { kind: "unchanged", reason: "all-skipped" };

  const result = mergeAndValidate(existing, incoming, diff, accepted);
  if (result.model && result.isValid) {
    return { kind: "merged", model: result.model, applied: accepted.size };
  }
  // Diagnostic messages end in a full stop, and every caller ends the
  // reason with one of its own; drop the message's so none prints "..".
  const reasons = result.diagnostics.map((d) => d.message.replace(/\.+$/, "")).join("; ");
  const what = result.model
    ? `produced ${result.diagnostics.length} structural error(s)`
    : "was refused";
  return {
    kind: "failed",
    reason: `the merge into ${target} ${what}${reasons ? `: ${reasons}` : ""}`,
    diagnostics: result.diagnostics,
  };
}

function describe(
  delta: ModelDelta,
  position: number,
  total: number,
  notes: readonly string[],
): string {
  const lines = [
    `[${position + 1}/${total}] ${delta.breakingLevel.padEnd(LEVEL_WIDTH)}  `
    + `${delta.kind.padEnd(KIND_WIDTH)}  ${deltaLabel(delta)}`,
    ...delta.changeDescriptions.map((d) => `      ${d}`),
    ...notes.map((n) => `      ${n}`),
  ];
  return lines.join("\n") + "\n";
}

/** "Possible rename" notes, as the VS Code review shows them. */
function synonymNotes(diff: ModelDiffResult): Map<number, string[]> {
  const notes = new Map<number, string[]>();
  const add = (index: number, note: string) => {
    notes.set(index, [...(notes.get(index) ?? []), note]);
  };
  for (const c of diff.synonymCandidates) {
    add(c.removedIndex, `possible rename: see added "${c.addedName}"`);
    add(c.addedIndex, `possible rename: see removed "${c.removedName}"`);
  }
  return notes;
}

/**
 * A `ReviewIo` on stdin and stderr. Interactive only when both are
 * terminals: a run under a pipe or in CI must never wait on a prompt
 * (the spec's riskiest line). Close it when the review ends.
 */
export function terminalIo(assumeYes: boolean): ReviewIo & { close(): void; } {
  const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY);
  let rl: Interface | undefined;
  let ended = false;
  return {
    interactive,
    assumeYes,
    ask(prompt) {
      if (ended) return Promise.resolve(undefined);
      if (!rl) {
        rl = createInterface({ input: process.stdin, output: process.stderr });
        // Stdin can close between two questions, not only during one;
        // a later question on a closed interface throws, so remember it.
        rl.on("close", () => {
          ended = true;
        });
      }
      const line = rl;
      return new Promise((resolve) => {
        const onClose = () => {
          ended = true;
          resolve(undefined);
        };
        line.once("close", onClose);
        line.question(prompt, (answer) => {
          line.off("close", onClose);
          resolve(answer);
        });
      });
    },
    say(text) {
      process.stderr.write(text);
    },
    close() {
      rl?.close();
    },
  };
}
