/**
 * The shared non-entity name list (docs/specs/code-import-non-entity-names.spec.md).
 */
import { describe, expect, it } from "vitest";
import {
  hasIdentifierMember,
  identifierMember,
  skippedByName,
  skippedWarning,
  snakeIdName,
} from "../../src/formats/nonEntityNames.js";

describe("skippedByName", () => {
  it("skips an exact name only without an identifier", () => {
    expect(skippedByName("Event", "typescript", false)).toBe(true);
    expect(skippedByName("Event", "typescript", true)).toBe(false);
    expect(skippedByName("Event", "jvm", true)).toBe(false);
  });

  it("skips a suffix match whatever its fields", () => {
    expect(skippedByName("UserProps", "typescript", true)).toBe(true);
    expect(skippedByName("OrderDto", "jvm", true)).toBe(true);
  });

  it("keeps the JVM framework names to the JVM", () => {
    expect(skippedByName("Service", "jvm", false)).toBe(true);
    expect(skippedByName("Service", "typescript", false)).toBe(false);
    expect(skippedByName("OrderService", "typescript", false)).toBe(false);
  });

  it("keeps an ordinary name", () => {
    expect(skippedByName("Shipment", "jvm", false)).toBe(false);
  });
});

describe("hasIdentifierMember", () => {
  it("reads id, <camel>Id and <snake>_id", () => {
    expect(hasIdentifierMember("Event", ["id"])).toBe(true);
    expect(hasIdentifierMember("Event", ["eventId"])).toBe(true);
    expect(hasIdentifierMember("Event", ["event_id"])).toBe(true);
    expect(hasIdentifierMember("ServiceRequest", ["service_request_id"])).toBe(true);
    expect(hasIdentifierMember("ServiceRequest", ["serviceRequestId"])).toBe(true);
  });

  it("does not take another type's id or a missing member list", () => {
    expect(hasIdentifierMember("Event", ["shipmentId", "eventTimestamp"])).toBe(false);
    expect(hasIdentifierMember("Event", undefined)).toBe(false);
  });
});

describe("identifierMember", () => {
  it("returns the first of id, <camel>Id and <snake>_id that is present", () => {
    expect(identifierMember("Event", ["event_id", "eventId", "id"])).toBe("id");
    expect(identifierMember("Event", ["event_id", "eventId"])).toBe("eventId");
    expect(identifierMember("OrderItem", ["order_item_id"])).toBe("order_item_id");
    expect(identifierMember("Event", ["name"])).toBeUndefined();
  });

  it("reads both snake spellings of a name with a run of capitals", () => {
    expect(identifierMember("DTO", ["dto_id"])).toBe("dto_id");
    expect(identifierMember("DTO", ["d_t_o_id"])).toBe("d_t_o_id");
  });

  it("names the same snake field the reference-mode fallback does", () => {
    expect(snakeIdName("OrderItem")).toBe("order_item_id");
    expect(snakeIdName("Event")).toBe("event_id");
  });
});

describe("skippedWarning", () => {
  it("is absent when nothing was skipped", () => {
    expect(skippedWarning([], "typescript")).toBeUndefined();
  });

  it("names each skipped type once, sorted, in the singular or plural", () => {
    expect(skippedWarning(["Props"], "typescript")).toBe(
      "Skipped 1 class or interface whose name marks it as a non-entity: Props. "
        + "A type with an identifier (a field id, <name>Id or <name>_id) "
        + "is kept unless its name only ends in a listed word.",
    );
    expect(skippedWarning(["Props", "Context", "Props"], "jvm")).toBe(
      "Skipped 2 classes or interfaces whose names mark them as non-entities: Context, Props. "
        + "A type with an identifier (a field id, <name>Id or <name>_id, or an @Id field) "
        + "is kept unless its name only ends in a listed word.",
    );
  });
});
