/**
 * Kotlin domain code declares properties in the primary constructor and
 * often has no class body (barwise-dyq). The importer returned an empty
 * model for such a project, exit 0 and no warning naming a class. These
 * are the four files of trial/findings/barwise-dyq, and the shapes around
 * them that the constructor reader must not trip on.
 */
import { ValidationEngine } from "@barwise/core";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectKotlinTypeDefinitions } from "../../src/context/TypeCollector.js";
import { JavaImportFormat } from "../../src/formats/JavaImportFormat.js";
import { KotlinImportFormat } from "../../src/formats/KotlinImportFormat.js";

const REPRODUCTION: Record<string, string> = {
  "Tenant.kt": `package com.example

data class Tenant(val tenantId: String, val name: String)
`,
  "User.kt": `package com.example

sealed class User(val userId: String)
class AnonymousUser(userId: String) : User(userId)
class IdentifiedUser(userId: String, val email: String) : User(userId)
`,
  "Event.kt": `package com.example

import java.time.Instant

/** A product event, recorded per tenant. */
data class Event(
  val eventId: String,
  val tenant: Tenant,
  val name: String,
  val occurredAt: Instant,
  val properties: List<EventProperty> = emptyList(),
)
`,
  "EventProperty.kt": `package com.example

data class EventProperty(val key: String, val value: String)
`,
};

describe("Kotlin import of constructor-property classes (barwise-dyq)", () => {
  let dir: string;
  beforeEach(() => {
    dir = join(tmpdir(), `barwise-dyq-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function importKotlin(files: Record<string, string>) {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return new KotlinImportFormat().parseAsync!(dir);
  }

  it("imports every class of the reproduction as an entity type", async () => {
    const { model } = await importKotlin(REPRODUCTION);
    const names = model.objectTypes.map((o) => o.name).sort();
    expect(names).toEqual(
      ["AnonymousUser", "Event", "EventProperty", "IdentifiedUser", "Tenant", "User"],
    );
    expect(model.objectTypes.every((o) => o.kind === "entity")).toBe(true);
  });

  it("makes each class of the sealed hierarchy a subtype of its supertype", async () => {
    const { model } = await importKotlin(REPRODUCTION);
    const pairs = model.subtypeFacts.map((sf) =>
      `${model.getObjectType(sf.subtypeId)!.name} < ${model.getObjectType(sf.supertypeId)!.name}`
    ).sort();
    expect(pairs).toEqual(["AnonymousUser < User", "IdentifiedUser < User"]);
  });

  it("makes a fact type of each property typed by another class, a collection by its element", async () => {
    const { model } = await importKotlin(REPRODUCTION);
    expect(model.factTypes.map((f) => f.name).sort()).toEqual(
      ["Event has EventProperty", "Event has Tenant"],
    );
  });

  it("reads a reference mode from a constructor property", async () => {
    const { model } = await importKotlin(REPRODUCTION);
    expect(model.getObjectTypeByName("Tenant")!.referenceMode).toBe("tenantId");
    expect(model.getObjectTypeByName("Event")!.referenceMode).toBe("eventId");
  });

  it("imports a model with no structural errors", async () => {
    const { model } = await importKotlin(REPRODUCTION);
    const errors = new ValidationEngine().validate(model).filter((d) => d.severity === "error");
    expect(errors).toEqual([]);
  });

  it("leaves the Java importer's output alone: a plain field named after a class makes no fact", async () => {
    writeFileSync(
      join(dir, "Tenant.java"),
      "public class Tenant {\n  private String tenantId;\n}\n",
    );
    writeFileSync(
      join(dir, "Event.java"),
      "public class Event {\n  private String eventId;\n  private Tenant tenant;\n}\n",
    );
    const { model } = await new JavaImportFormat().parseAsync!(dir);
    expect(model.objectTypes.map((o) => o.name).sort()).toEqual(["Event", "Tenant"]);
    expect(model.factTypes).toEqual([]);
  });
});

describe("collectKotlinTypeDefinitions", () => {
  const collect = (src: string) => collectKotlinTypeDefinitions(src, "X.kt");

  it("reads only val and var parameters as properties", () => {
    const [t] = collect("class IdentifiedUser(userId: String, val email: String) : User(userId)");
    expect(t!.properties).toEqual([{ name: "email", type: "String" }]);
    expect(t!.supertypes).toEqual(["User"]);
  });

  it("keeps a function-typed parameter from swallowing the ones after it", () => {
    const [t] = collect(
      "data class Button(val onClick: (String) -> Unit, val label: String, val tags: Map<String, Tag>)",
    );
    expect(t!.properties!.map((p) => p.name)).toEqual(["onClick", "label", "tags"]);
    expect(t!.properties![2]!.type).toBe("Map<String, Tag>");
  });

  it("strips annotations, modifiers and defaults, and reads a body after the constructor", () => {
    const [t] = collect(`@Serializable
data class Order @Inject constructor(
  @SerialName("id") override val orderId: Long,
  private val customer: Customer? = null,
) : Entity<Long>(), Auditable {
  val total: Int = 0
}`);
    expect(t!.name).toBe("Order");
    expect(t!.properties).toEqual([
      { name: "orderId", type: "Long" },
      { name: "customer", type: "Customer?" },
    ]);
    expect(t!.supertypes).toEqual(["Entity", "Auditable"]);
    expect(t!.members).toEqual(["orderId", "customer", "total"]);
  });

  it("reads a sealed interface with no body, and a generic class", () => {
    const types = collect("sealed interface Shape\ndata class Box<T>(val item: T) : Shape\n");
    expect(types.map((t) => [t.name, t.kind])).toEqual([["Shape", "interface"], ["Box", "class"]]);
    expect(types[1]!.supertypes).toEqual(["Shape"]);
  });

  it("lists an interface with a body once", () => {
    const types = collect("interface Priced {\n  val price: Long\n}\n");
    expect(types.map((t) => [t.name, t.kind])).toEqual([["Priced", "interface"]]);
  });

  it("leaves an enum class to the enum pattern, once", () => {
    const types = collect("enum class Status(val code: Int) { OPEN(1), CLOSED(2) }");
    expect(types.map((t) => [t.name, t.kind])).toEqual([["Status", "enum"]]);
  });

  it("finds a class with a body and no constructor, as before", () => {
    const [t] = collect("open class Account {\n  var balance: Long = 0\n}\n");
    expect(t!.name).toBe("Account");
    expect(t!.members).toEqual(["balance"]);
    expect(t!.properties).toBeUndefined();
  });
});
