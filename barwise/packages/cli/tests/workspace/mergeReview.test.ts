/**
 * The per-change merge review (docs/specs/import-merge-review.spec.md,
 * workstream 2), run against real models through a scripted `ReviewIo`,
 * so every key, the order, the invalid-result loop and both refusals are
 * tested without a terminal.
 */

import { type OrmModel, OrmYamlSerializer } from "@barwise/core";
import { diffModels, MERGE_DIFF_OPTIONS } from "@barwise/core/diff";
import { describe, expect, it } from "vitest";
import { type MergeOutcome, type ReviewIo, reviewMerge } from "../../src/workspace/mergeReview.js";

const serializer = new OrmYamlSerializer();

/** A model of entity types; `name` or `name@id` for a type whose id differs. */
function model(...types: string[]): OrmModel {
  const lines = types.map((t) => {
    const [name, id] = t.split("@") as [string, string | undefined];
    const lower = name.toLowerCase();
    return `    - { id: ${
      id ?? `ot-${lower}`
    }, name: ${name}, kind: entity, reference_mode: ${lower}_id }`;
  });
  return serializer.deserialize(
    ['orm_version: "1.1"', "model:", "  name: m", "  object_types:", ...lines, ""].join("\n"),
  );
}

/** A ReviewIo that answers from a script and records what it was shown. */
function scripted(
  answers: (string | undefined)[],
  opts: { interactive?: boolean; assumeYes?: boolean; } = {},
) {
  const prompts: string[] = [];
  let shown = "";
  const io: ReviewIo = {
    interactive: opts.interactive ?? true,
    assumeYes: opts.assumeYes ?? false,
    ask: (prompt) => {
      prompts.push(prompt);
      if (answers.length === 0) throw new Error(`unexpected prompt: ${prompt}`);
      return Promise.resolve(answers.shift());
    },
    say: (text) => {
      shown += text;
    },
  };
  return { io, prompts, shown: () => shown };
}

/**
 * Person, plus Order and the fact type "Person places Order" when
 * `withOrder`: accepting the fact type without Order leaves a role with
 * no player, which the merge refuses or reports as invalid.
 */
function ordering(withOrder: boolean): OrmModel {
  const yaml = [
    'orm_version: "1.1"',
    "model:",
    "  name: m",
    "  object_types:",
    "    - { id: ot-person, name: Person, kind: entity, reference_mode: person_id }",
    ...(withOrder
      ? [
        "    - { id: ot-order, name: Order, kind: entity, reference_mode: order_id }",
        "  fact_types:",
        "    - id: ft-places",
        "      name: Person places Order",
        "      roles:",
        "        - { id: ft-places.person, player: ot-person, role_name: places }",
        "        - { id: ft-places.order, player: ot-order, role_name: is placed by }",
        "      readings:",
        '        - "{0} places {1}"',
      ]
      : []),
    "",
  ];
  return serializer.deserialize(yaml.join("\n"));
}

function review(existing: OrmModel, incoming: OrmModel, io: ReviewIo): Promise<MergeOutcome> {
  return reviewMerge(
    existing,
    incoming,
    diffModels(existing, incoming, MERGE_DIFF_OPTIONS),
    io,
    "m.orm.yaml",
  );
}

function names(outcome: MergeOutcome): string[] {
  if (outcome.kind !== "merged") {
    throw new Error(`expected a merge, got ${JSON.stringify(outcome)}`);
  }
  return outcome.model.objectTypes.map((o) => o.name).sort();
}

// Person stays; Customer and Region are removed (breaking); Order and
// Shipment are added (safe).
const existing = () => model("Person", "Customer", "Region");
const incoming = () => model("Person", "Order", "Shipment");

describe("reviewMerge at a terminal", () => {
  it("asks about breaking changes first, and Enter takes each default", async () => {
    const { io, prompts, shown } = scripted(["", "", "", ""]);
    const outcome = await review(existing(), incoming(), io);

    expect(names(outcome)).toEqual(["Customer", "Order", "Person", "Region", "Shipment"]);
    // Removals default to no, additions to yes; the capital shows it.
    expect(prompts).toEqual([
      "Apply this change [y,N,a,d,q,?]? ",
      "Apply this change [y,N,a,d,q,?]? ",
      "Apply this change [Y,n,a,d,q,?]? ",
      "Apply this change [Y,n,a,d,q,?]? ",
    ]);
    const headers = shown().split("\n").filter((l) => l.startsWith("["));
    expect(headers.map((h) => h.replace(/\s+/g, " "))).toEqual([
      "[1/4] breaking removed Object type: Customer",
      "[2/4] breaking removed Object type: Region",
      "[3/4] safe added Object type: Order",
      "[4/4] safe added Object type: Shipment",
    ]);
    expect(shown()).toContain("Accepted 2 of 4 change(s); skipped 2.");
  });

  it("applies a removal only when the user says y to it", async () => {
    const { io } = scripted(["y", "n", "n", "y"]);
    expect(names(await review(existing(), incoming(), io))).toEqual([
      "Person",
      "Region",
      "Shipment",
    ]);
  });

  it("a applies the rest of the additions but still asks about each removal", async () => {
    // a on Customer applies it; Region is still asked about; the two
    // additions are applied without a prompt.
    const { io, prompts } = scripted(["a", "n"]);
    const outcome = await review(existing(), incoming(), io);
    expect(names(outcome)).toEqual(["Order", "Person", "Region", "Shipment"]);
    expect(prompts).toHaveLength(2);
  });

  it("d skips this change and every remaining one", async () => {
    const { io, prompts } = scripted(["n", "n", "y", "d"]);
    expect(names(await review(existing(), incoming(), io))).toEqual([
      "Customer",
      "Order",
      "Person",
      "Region",
    ]);
    expect(prompts).toHaveLength(4);

    const skipAll = scripted(["d"]);
    expect(await review(existing(), incoming(), skipAll.io)).toEqual({
      kind: "unchanged",
      reason: "all-skipped",
    });
  });

  it("q quits, and so does the end of input", async () => {
    expect(await review(existing(), incoming(), scripted(["y", "q"]).io)).toEqual({ kind: "quit" });
    expect(await review(existing(), incoming(), scripted([undefined]).io)).toEqual({
      kind: "quit",
    });
  });

  it("? and an unknown key print the help and ask again", async () => {
    const { io, prompts, shown } = scripted(["?", "x", "n", "", "", ""]);
    await review(existing(), incoming(), io);
    expect(prompts).toHaveLength(6);
    expect(shown().match(/q - quit; write nothing/g)).toHaveLength(2);
  });

  it("never writes an invalid merge: it offers the walk again with the last answers as defaults", async () => {
    // Skip Order, keep the fact type it plays: not a valid model.
    const first = scripted(["", "", ""]);
    const probe = await review(ordering(false), ordering(true), first.io);
    expect(probe.kind).toBe("merged");
    const order = first.shown().split("\n").filter((l) => l.startsWith("["));
    const orderAt = order.findIndex((l) => l.includes("Object type: Order"));
    expect(orderAt).toBeGreaterThanOrEqual(0);

    const answers = order.map((_, i) => (i === orderAt ? "n" : "y"));
    const { io, prompts, shown } = scripted([...answers, "r", ...order.map(() => "y")]);
    const outcome = await review(ordering(false), ordering(true), io);

    expect(shown()).toMatch(
      /The merge into m\.orm\.yaml (was refused|produced \d+ structural error)/,
    );
    expect(prompts[order.length]).toBe("Review again or quit [r,Q]? ");
    // The reason ends in one full stop, not the diagnostic's and its own.
    expect(shown()).not.toMatch(/\.\.\n/);
    // The second pass offers the first pass's answers as its defaults.
    expect(prompts[order.length + 1 + orderAt]).toBe("Apply this change [y,N,a,d,q,?]? ");
    expect(names(outcome)).toEqual(["Order", "Person"]);
  });

  it("fails with exit 1, writing nothing, when the user does not ask to review again", async () => {
    const first = scripted(["", "", ""]);
    await review(ordering(false), ordering(true), first.io);
    const order = first.shown().split("\n").filter((l) => l.startsWith("["));
    const answers = order.map((l) => (l.includes("Object type: Order") ? "n" : "y"));
    expect(await review(ordering(false), ordering(true), scripted([...answers, ""]).io))
      .toMatchObject({ kind: "refused", exitCode: 1 });
  });
});

describe("reviewMerge with no one to ask", () => {
  it("takes each default under --yes without a prompt", async () => {
    const { io, prompts } = scripted([], { interactive: false, assumeYes: true });
    expect(names(await review(existing(), incoming(), io))).toEqual([
      "Customer",
      "Order",
      "Person",
      "Region",
      "Shipment",
    ]);
    expect(prompts).toEqual([]);
  });

  it("refuses with exit 2, naming --yes, when there is no terminal", async () => {
    const { io, prompts } = scripted([], { interactive: false });
    const outcome = await review(existing(), incoming(), io);
    expect(outcome).toMatchObject({ kind: "refused", exitCode: 2 });
    expect((outcome as { reason: string; }).reason).toContain("Pass --yes");
    expect(prompts).toEqual([]);
  });

  it("reports no changes without asking, with or without a terminal", async () => {
    for (const interactive of [true, false]) {
      const { io } = scripted([], { interactive });
      expect(await review(existing(), existing(), io)).toEqual({
        kind: "unchanged",
        reason: "no-changes",
      });
    }
  });
});
