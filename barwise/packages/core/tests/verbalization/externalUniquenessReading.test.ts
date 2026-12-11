/**
 * External uniqueness in the FORML sentence (barwise-irx): "For each A and
 * B, at most one C ..." from each binary's reading, where the constraint
 * has that shape, and the sentence that names the players only where it
 * does not.
 */
import { describe, expect, it } from "vitest";
import { OrmModel } from "../../src/model/OrmModel.js";
import { ConstraintVerbalizer } from "../../src/verbalization/ConstraintVerbalizer.js";

const verbalizer = new ConstraintVerbalizer();

/** The constraint's sentence, read under a fact type it spans. */
function constraintText(model: OrmModel, factTypeId: string): string | undefined {
  return verbalizer.verbalizeAll(factTypeId, model)
    .map((v) => v.text)
    .find((t) => t.startsWith("For each") || t.startsWith("The combination"));
}

interface Arm {
  readonly name: string;
  readonly player: string;
  readonly readings: readonly string[];
}

/**
 * A model whose `common` entity plays role 0 of one binary per arm, with
 * the arm's player in role 1, and an external uniqueness over every role
 * 1. Returns the constraint's sentence.
 */
function sentence(common: string, arms: readonly Arm[]): string {
  const model = new OrmModel({ name: "Test" });
  const ids = new Map<string, string>();
  const player = (name: string, kind: "entity" | "value") => {
    if (!ids.has(name)) {
      const ot = kind === "entity"
        ? model.addObjectType({ name, kind, referenceMode: `${name.toLowerCase()}_id` })
        : model.addObjectType({ name, kind });
      ids.set(name, ot.id);
    }
    return ids.get(name)!;
  };
  const commonId = player(common, "entity");
  const roleIds: string[] = [];
  const factTypeIds: string[] = [];
  arms.forEach((arm, i) => {
    const ft = model.addFactType({
      name: arm.name,
      roles: [
        { id: `c${i}`, name: "of", playerId: commonId },
        { id: `a${i}`, name: "for", playerId: player(arm.player, "value") },
      ],
      readings: [...arm.readings],
    });
    roleIds.push(`a${i}`);
    factTypeIds.push(ft.id);
  });
  model.addConstraint({ type: "external_uniqueness", roleIds });
  return constraintText(model, factTypeIds[0]!) ?? "<none>";
}

describe("external uniqueness as a FORML sentence", () => {
  it("joins each binary's reading that opens with the common player", () => {
    expect(sentence("Room", [
      { name: "Room is in Wing", player: "Wing", readings: ["{0} is in {1}"] },
      { name: "Room has RoomNumber", player: "RoomNumber", readings: ["{0} has {1}"] },
    ])).toBe(
      "For each Wing and RoomNumber, at most one Room is in that Wing and has that RoomNumber.",
    );
  });

  it("lists three players with commas", () => {
    expect(sentence("Flight", [
      { name: "Flight has Carrier", player: "Carrier", readings: ["{0} has {1}"] },
      { name: "Flight has FlightNumber", player: "FlightNumber", readings: ["{0} has {1}"] },
      { name: "Flight departs on Date", player: "Date", readings: ["{0} departs on {1}"] },
    ])).toBe(
      "For each Carrier, FlightNumber and Date, at most one Flight has that Carrier"
        + " and has that FlightNumber and departs on that Date.",
    );
  });

  it("writes whole readings when a binary has none that opens with the common player", () => {
    expect(sentence("Room", [
      { name: "Wing houses Room", player: "Wing", readings: ["{1} houses {0}"] },
      { name: "Room has RoomNumber", player: "RoomNumber", readings: ["{0} has {1}"] },
    ])).toBe(
      "For each Wing and RoomNumber, there is at most one Room such that"
        + " that Wing houses that Room and that Room has that RoomNumber.",
    );
  });

  it("keeps the players-only sentence when two roles share a player", () => {
    expect(sentence("Person", [
      { name: "Person has Name", player: "Name", readings: ["{0} has {1}"] },
      { name: "Person has nickname Name", player: "Name", readings: ["{0} has nickname {1}"] },
    ])).toBe("The combination of Name and Name is unique across fact types.");
  });

  it("keeps the players-only sentence when a role is in a fact type that is not a binary", () => {
    const model = new OrmModel({ name: "Test" });
    const seat = model.addObjectType({ name: "Seat", kind: "entity", referenceMode: "seat_id" });
    const row = model.addObjectType({ name: "Row", kind: "value" });
    const hall = model.addObjectType({ name: "Hall", kind: "value" });
    const nr = model.addObjectType({ name: "SeatNumber", kind: "value" });
    const inRow = model.addFactType({
      name: "Seat is in Row of Hall",
      roles: [
        { id: "s1", name: "is in", playerId: seat.id },
        { id: "s2", name: "row", playerId: row.id },
        { id: "s3", name: "hall", playerId: hall.id },
      ],
      readings: ["{0} is in {1} of {2}"],
    });
    model.addFactType({
      name: "Seat has SeatNumber",
      roles: [{ id: "n1", name: "has", playerId: seat.id }, {
        id: "n2",
        name: "of",
        playerId: nr.id,
      }],
      readings: ["{0} has {1}"],
    });
    model.addConstraint({ type: "external_uniqueness", roleIds: ["s2", "n2"] });
    expect(constraintText(model, inRow.id))
      .toBe("The combination of Row and SeatNumber is unique across fact types.");
  });

  it("keeps the players-only sentence when the other roles have no common player", () => {
    const model = new OrmModel({ name: "Test" });
    const room = model.addObjectType({ name: "Room", kind: "entity", referenceMode: "room_id" });
    const desk = model.addObjectType({ name: "Desk", kind: "entity", referenceMode: "desk_id" });
    const wing = model.addObjectType({ name: "Wing", kind: "value" });
    const nr = model.addObjectType({ name: "RoomNumber", kind: "value" });
    const inWing = model.addFactType({
      name: "Room is in Wing",
      roles: [{ id: "r1", name: "is in", playerId: room.id }, {
        id: "r2",
        name: "has",
        playerId: wing.id,
      }],
      readings: ["{0} is in {1}"],
    });
    model.addFactType({
      name: "Desk has RoomNumber",
      roles: [{ id: "d1", name: "has", playerId: desk.id }, {
        id: "d2",
        name: "of",
        playerId: nr.id,
      }],
      readings: ["{0} has {1}"],
    });
    model.addConstraint({ type: "external_uniqueness", roleIds: ["r2", "d2"] });
    expect(constraintText(model, inWing.id))
      .toBe("The combination of Wing and RoomNumber is unique across fact types.");
  });
});
