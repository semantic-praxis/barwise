/**
 * Tests for the jvmModelBuilder.
 *
 * Verifies that CodeContext is correctly converted into an ORM model
 * with proper entity types, value types, fact types, and constraints.
 */
import { describe, expect, it } from "vitest";
import { buildModelFromJvmContext } from "../../src/formats/jvmModelBuilder.js";
import type { CodeContext } from "../../src/types.js";

function emptyContext(overrides?: Partial<CodeContext>): CodeContext {
  return {
    root: "/test",
    language: "java",
    types: [],
    validations: [],
    stateTransitions: [],
    annotations: [],
    filesAnalyzed: [],
    ...overrides,
  };
}

describe("buildModelFromJvmContext", () => {
  it("creates a model with the given name", () => {
    const ctx = emptyContext();
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(ctx, "Test Model", warnings);

    expect(model.name).toBe("Test Model");
  });

  describe("enum extraction", () => {
    it("converts enums to value types with value constraints", () => {
      const ctx = emptyContext({
        types: [
          {
            name: "OrderStatus",
            kind: "enum",
            members: ["DRAFT", "SUBMITTED", "FULFILLED"],
            filePath: "OrderStatus.java",
            startLine: 1,
            sourceText: "enum OrderStatus { ... }",
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      const ot = model.getObjectTypeByName("OrderStatus");
      expect(ot).toBeDefined();
      expect(ot!.kind).toBe("value");
      expect(ot!.valueConstraint?.values).toEqual(["DRAFT", "SUBMITTED", "FULFILLED"]);
    });
  });

  describe("@Entity extraction", () => {
    it("converts @Entity-annotated classes to entity types", () => {
      const ctx = emptyContext({
        types: [
          {
            name: "Customer",
            kind: "class",
            members: ["id", "name"],
            filePath: "Customer.java",
            startLine: 1,
            sourceText: "class Customer { ... }",
          },
        ],
        annotations: [
          {
            targetName: "Customer",
            targetKind: "class",
            className: "Customer",
            annotation: "Entity",
            parameters: {},
            filePath: "Customer.java",
            line: 1,
            sourceText: "@Entity",
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      const ot = model.getObjectTypeByName("Customer");
      expect(ot).toBeDefined();
      expect(ot!.kind).toBe("entity");
    });

    it("infers reference mode from @Id annotation", () => {
      const ctx = emptyContext({
        types: [
          {
            name: "Employee",
            kind: "class",
            members: ["employeeId", "name"],
            filePath: "Employee.java",
            startLine: 1,
            sourceText: "class Employee { ... }",
          },
        ],
        annotations: [
          {
            targetName: "Employee",
            targetKind: "class",
            className: "Employee",
            annotation: "Entity",
            parameters: {},
            filePath: "Employee.java",
            line: 1,
            sourceText: "@Entity",
          },
          {
            targetName: "employeeId",
            targetKind: "field",
            className: "Employee",
            annotation: "Id",
            parameters: {},
            filePath: "Employee.java",
            line: 3,
            sourceText: "@Id",
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      const ot = model.getObjectTypeByName("Employee");
      expect(ot).toBeDefined();
      expect(ot!.referenceMode).toBe("employeeId");
    });
  });

  describe("interface/class extraction", () => {
    it("converts non-entity interfaces to entity types", () => {
      const ctx = emptyContext({
        types: [
          {
            name: "Order",
            kind: "interface",
            members: ["id", "total"],
            filePath: "Order.java",
            startLine: 1,
            sourceText: "interface Order { ... }",
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      const ot = model.getObjectTypeByName("Order");
      expect(ot).toBeDefined();
      expect(ot!.kind).toBe("entity");
    });

    it("excludes utility types", () => {
      const ctx = emptyContext({
        types: [
          {
            name: "OrderService",
            kind: "class",
            members: [],
            filePath: "OrderService.java",
            startLine: 1,
            sourceText: "class OrderService { ... }",
          },
          {
            name: "OrderController",
            kind: "class",
            members: [],
            filePath: "OrderController.java",
            startLine: 1,
            sourceText: "class OrderController { ... }",
          },
          {
            name: "OrderDTO",
            kind: "class",
            members: [],
            filePath: "OrderDTO.java",
            startLine: 1,
            sourceText: "class OrderDTO { ... }",
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      expect(model.getObjectTypeByName("OrderService")).toBeUndefined();
      expect(model.getObjectTypeByName("OrderController")).toBeUndefined();
      expect(model.getObjectTypeByName("OrderDTO")).toBeUndefined();
    });
  });

  describe("@ManyToOne fact types", () => {
    it("creates fact types from @ManyToOne annotations", () => {
      const ctx = emptyContext({
        types: [
          {
            name: "Order",
            kind: "class",
            members: ["id", "customer"],
            filePath: "Order.java",
            startLine: 1,
            sourceText: "class Order { ... }",
          },
          {
            name: "Customer",
            kind: "class",
            members: ["id", "name"],
            filePath: "Customer.java",
            startLine: 1,
            sourceText: "class Customer { ... }",
          },
        ],
        annotations: [
          {
            targetName: "Order",
            targetKind: "class",
            className: "Order",
            annotation: "Entity",
            parameters: {},
            filePath: "Order.java",
            line: 1,
            sourceText: "@Entity",
          },
          {
            targetName: "Customer",
            targetKind: "class",
            className: "Customer",
            annotation: "Entity",
            parameters: {},
            filePath: "Customer.java",
            line: 1,
            sourceText: "@Entity",
          },
          {
            targetName: "customer",
            targetKind: "field",
            className: "Order",
            annotation: "ManyToOne",
            parameters: {},
            filePath: "Order.java",
            line: 4,
            sourceText: "@ManyToOne",
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      expect(model.factTypes.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("state transitions", () => {
    it("creates value types from state transition fields", () => {
      const ctx = emptyContext({
        stateTransitions: [
          {
            stateField: "orderStatus",
            filePath: "OrderService.java",
            startLine: 10,
            sourceText: "switch (orderStatus) { ... }",
            transitions: [
              { from: "DRAFT", to: "SUBMITTED" },
              { from: "SUBMITTED", to: "FULFILLED" },
            ],
          },
        ],
      });
      const warnings: string[] = [];
      const model = buildModelFromJvmContext(ctx, "Test", warnings);

      const ot = model.getObjectTypeByName("OrderStatus");
      expect(ot).toBeDefined();
      expect(ot!.kind).toBe("value");
      expect(ot!.valueConstraint?.values).toContain("DRAFT");
      expect(ot!.valueConstraint?.values).toContain("SUBMITTED");
      expect(ot!.valueConstraint?.values).toContain("FULFILLED");
    });
  });

  describe("constraint annotations in warnings", () => {
    it("tracks @NotNull, @Size etc. as warnings", () => {
      const ctx = emptyContext({
        annotations: [
          {
            targetName: "name",
            targetKind: "field",
            className: "Product",
            annotation: "NotNull",
            parameters: {},
            filePath: "Product.java",
            line: 5,
            sourceText: "@NotNull",
          },
          {
            targetName: "name",
            targetKind: "field",
            className: "Product",
            annotation: "Size",
            parameters: { min: 1, max: 100 },
            filePath: "Product.java",
            line: 6,
            sourceText: "@Size(min = 1, max = 100)",
          },
        ],
      });
      const warnings: string[] = [];
      buildModelFromJvmContext(ctx, "Test", warnings);

      expect(warnings.some((w) => w.includes("@NotNull"))).toBe(true);
      expect(warnings.some((w) => w.includes("@Size"))).toBe(true);
    });
  });

  describe("empty context", () => {
    it("warns when no types or annotations found", () => {
      const ctx = emptyContext();
      const warnings: string[] = [];
      buildModelFromJvmContext(ctx, "Test", warnings);

      expect(warnings).toContain("No types or annotations found in scope");
    });
  });
});

describe("buildModelFromJvmContext: names on the non-entity list (barwise-tn4)", () => {
  function cls(name: string, members: string[]): CodeContext["types"][number] {
    return {
      name,
      kind: "class",
      members,
      filePath: `${name}.java`,
      startLine: 1,
      endLine: 1,
      sourceText: `class ${name} { ... }`,
      referencedBy: [],
    };
  }

  it("keeps an exact name with an identifier, even one that is also a suffix", () => {
    // `Service` is both an exact name and a suffix on the JVM list. The
    // exact test runs first, so an identified Service is kept; OrderService
    // only ends in the word, so its id does not keep it.
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(
      emptyContext({ types: [cls("Service", ["id", "name"]), cls("OrderService", ["id"])] }),
      "Test",
      warnings,
    );

    expect(model.getObjectTypeByName("Service")?.kind).toBe("entity");
    expect(model.getObjectTypeByName("OrderService")).toBeUndefined();
    expect(warnings).toContain(
      "Skipped 1 class or interface whose name marks it as a non-entity: OrderService. "
        + "A type with an identifier (a field id, <name>Id or <name>_id, or an @Id field) "
        + "is kept unless its name only ends in a listed word.",
    );
  });

  it("skips Event with no identifier and names it", () => {
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(
      emptyContext({ types: [cls("Event", ["occurredAt"])] }),
      "Test",
      warnings,
    );

    expect(model.getObjectTypeByName("Event")).toBeUndefined();
    expect(warnings.some((w) => w.includes("non-entity: Event."))).toBe(true);
  });

  it("leaves out of the warning a name that a later step adds", () => {
    // The class Event is skipped, but a type alias of the same name becomes
    // a value type afterwards, so the model has an Event after all.
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(
      emptyContext({
        types: [
          cls("Event", ["occurredAt"]),
          {
            name: "Event",
            kind: "type_alias",
            members: ["CREATED", "SHIPPED"],
            filePath: "Event.kt",
            startLine: 1,
            sourceText: "typealias Event = ...",
          },
        ],
      }),
      "Test",
      warnings,
    );

    expect(model.getObjectTypeByName("Event")?.kind).toBe("value");
    expect(warnings.some((w) => w.includes("non-entity"))).toBe(false);
  });

  it("still names a skipped class when a same-named alias was not added", () => {
    // A type alias with no members becomes nothing, so the class is still
    // missing from the model and is named.
    const warnings: string[] = [];
    buildModelFromJvmContext(
      emptyContext({
        types: [
          cls("Event", ["occurredAt"]),
          {
            name: "Event",
            kind: "type_alias",
            members: [],
            filePath: "Event.kt",
            startLine: 1,
            sourceText: "typealias Event = String",
          },
        ],
      }),
      "Test",
      warnings,
    );

    expect(warnings.some((w) => w.includes("non-entity: Event."))).toBe(true);
  });

  it("still names a skipped class when a state field makes a value type of its name", () => {
    // A field called `state` becomes the value type State, which is not
    // the skipped class State; the class's fields are gone, so it is named.
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(
      emptyContext({
        types: [cls("State", ["loading"])],
        stateTransitions: [
          {
            stateField: "state",
            filePath: "Order.java",
            startLine: 1,
            endLine: 5,
            sourceText: "switch (state) { ... }",
            transitions: [{ from: "OPEN", to: "CLOSED" }],
          },
        ],
      }),
      "Test",
      warnings,
    );

    expect(model.getObjectTypeByName("State")?.kind).toBe("value");
    expect(warnings.some((w) => w.includes("non-entity: State."))).toBe(true);
  });

  it("does not read the reference mode from an @Id in another file", () => {
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(
      emptyContext({
        types: [cls("Event", ["eventId"])],
        annotations: [
          {
            targetName: "uuid",
            targetKind: "field",
            className: "Event",
            annotation: "Id",
            parameters: {},
            filePath: "audit/Event.java",
            line: 3,
            sourceText: "@Id",
          },
        ],
      }),
      "Test",
      warnings,
    );

    expect(model.getObjectTypeByName("Event")?.referenceMode).toBe("eventId");
  });

  it("does not let an @Id in another file of the same class name keep a type", () => {
    const warnings: string[] = [];
    const model = buildModelFromJvmContext(
      emptyContext({
        types: [cls("Event", ["occurredAt"])],
        annotations: [
          {
            targetName: "id",
            targetKind: "field",
            className: "Event",
            annotation: "Id",
            parameters: {},
            filePath: "other/Event.java",
            line: 3,
            sourceText: "@Id",
          },
        ],
      }),
      "Test",
      warnings,
    );

    expect(model.getObjectTypeByName("Event")).toBeUndefined();
    expect(warnings.some((w) => w.includes("non-entity: Event."))).toBe(true);
  });
});
