/**
 * A mandatory role on a unary, ternary or wider fact type names every
 * player (nary-mandatory-verbalization.spec.md). It used to write the
 * constrained role's player into every slot: "Each Appointment must:
 * Appointment is for Appointment with Appointment ...".
 */
import { describe, expect, it } from "vitest";
import { OrmModel } from "../../src/model/OrmModel.js";
import { ConstraintVerbalizer } from "../../src/verbalization/ConstraintVerbalizer.js";

/** Agent acting for Client files Claim, with the given readings. */
function files(readings: string[], mandatoryRole: "r-agent" | "r-client" | "r-claim") {
  return filesVerbalized(readings, mandatoryRole).map((v) => v.text);
}

function filesVerbalized(readings: string[], mandatoryRole: "r-agent" | "r-client" | "r-claim") {
  const model = new OrmModel({ name: "Test" });
  model.addObjectType({ id: "agent", name: "Agent", kind: "entity", referenceMode: "id" });
  model.addObjectType({ id: "client", name: "Client", kind: "entity", referenceMode: "id" });
  model.addObjectType({ id: "claim", name: "Claim", kind: "entity", referenceMode: "nr" });
  const ft = model.addFactType({
    id: "ft",
    name: "Agent acting for Client files Claim",
    roles: [
      { id: "r-agent", name: "files", playerId: "agent" },
      { id: "r-client", name: "is represented in", playerId: "client" },
      { id: "r-claim", name: "is filed in", playerId: "claim" },
    ],
    readings,
    constraints: [{ type: "mandatory", roleId: mandatoryRole }],
  });
  return new ConstraintVerbalizer().verbalizeAll(ft.id, model);
}

describe("mandatory on a non-binary fact type", () => {
  it("reads from a reading that opens with the constrained role", () => {
    expect(files(["{0} acting for {1} files {2}"], "r-agent")).toEqual([
      "Each Agent acting for some Client files some Claim.",
    ]);
  });

  it("prefers a later reading that opens with the role over the first", () => {
    expect(files(["{0} acting for {1} files {2}", "{2} is filed by {0} for {1}"], "r-claim"))
      .toEqual(["Each Claim is filed by some Agent for some Client."]);
  });

  it("names a placeholder the reading repeats with 'that' after its first mention", () => {
    // binary-reverse-reading-verbalization.spec.md: a second "some" would
    // introduce a second Client.
    expect(files(["{0} acting for {1} files {2} for {1}"], "r-claim")).toEqual([
      "For each Claim, some Agent acting for some Client files that Claim for that Client.",
    ]);
  });

  it("frames the first reading with 'For each' when no reading opens with the role", () => {
    expect(files(["{0} acting for {1} files {2}"], "r-claim")).toEqual([
      "For each Claim, some Agent acting for some Client files that Claim.",
    ]);
    expect(files(["{0} acting for {1} files {2}"], "r-client")).toEqual([
      "For each Client, some Agent acting for that Client files some Claim.",
    ]);
  });

  it("places a hyphen-bound lead after the quantifier, on either kind of role", () => {
    expect(files(["new- {0} acting for {1} files draft- {2}"], "r-agent")).toEqual([
      "Each new Agent acting for some Client files some draft Claim.",
    ]);
    expect(files(["{0} acting for {1} files draft- {2}"], "r-claim")).toEqual([
      "For each draft Claim, some Agent acting for some Client files that draft Claim.",
    ]);
  });

  it("supplies the space a flush placeholder leaves out, before a word in any script", () => {
    expect(files(["{0} acting for{1}files {2}"], "r-agent")).toEqual([
      "Each Agent acting for some Client files some Claim.",
    ]);
    expect(files(["{0} handelt für{1}über {2}"], "r-agent")).toEqual([
      "Each Agent handelt für some Client über some Claim.",
    ]);
    expect(files(["{0} files {2}{1}"], "r-agent")).toEqual([
      "Each Agent files some Claim some Client.",
    ]);
  });

  it("drops whitespace at the end of the reading before the period", () => {
    expect(files(["{0} acting for {1} files {2} "], "r-claim")).toEqual([
      "For each Claim, some Agent acting for some Client files that Claim.",
    ]);
    expect(files(["{0} acting for {1} files {2} for good "], "r-agent")).toEqual([
      "Each Agent acting for some Client files some Claim for good.",
    ]);
  });

  it("refers back to the subject with 'that' where its placeholder recurs", () => {
    expect(files(["{0} acting for {1} files {2} for {0}"], "r-agent")).toEqual([
      "Each Agent acting for some Client files some Claim for that Agent.",
    ]);
  });

  it("marks the quantifiers as keywords and points each reference at its own player", () => {
    const [v] = filesVerbalized(["{0} acting for {1} files {2}"], "r-claim");
    expect(v?.segments.map((seg) => [seg.kind, seg.text, seg.elementId])).toEqual([
      ["keyword", "For each ", undefined],
      ["object_type_ref", "Claim", "claim"],
      ["text", ", ", undefined],
      ["keyword", "some ", undefined],
      ["object_type_ref", "Agent", "agent"],
      ["text", " acting for ", undefined],
      ["keyword", "some ", undefined],
      ["object_type_ref", "Client", "client"],
      ["text", " files ", undefined],
      ["keyword", "that ", undefined],
      ["object_type_ref", "Claim", "claim"],
      ["text", ".", undefined],
    ]);
  });

  it("says a unary mandatory as its reading", () => {
    const model = new OrmModel({ name: "Test" });
    model.addObjectType({ id: "p", name: "Person", kind: "entity", referenceMode: "id" });
    const ft = model.addFactType({
      id: "ft",
      name: "Person breathes",
      roles: [{ id: "rp", name: "breathes", playerId: "p" }],
      readings: ["{0} breathes"],
      constraints: [{ type: "mandatory", roleId: "rp" }],
    });
    expect(new ConstraintVerbalizer().verbalizeAll(ft.id, model).map((v) => v.text)).toEqual([
      "Each Person breathes.",
    ]);
  });
});
