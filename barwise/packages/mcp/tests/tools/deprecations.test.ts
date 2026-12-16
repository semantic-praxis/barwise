/**
 * A deprecated tool's description names its replacement, and an agent
 * that follows it must reach a call that works. generate_diagram's
 * notice sent agents to export_model with format 'svg', which no
 * connector registers, so following it failed (barwise-0wa.ymj).
 *
 * The descriptions are read from the server's own listTools, and each
 * named format is called through export_model, so a notice that names a
 * format export_model refuses fails here whichever tool carries it. For
 * generate_schema, the call the notice describes must return what the
 * tool itself returns.
 * export_model reports a refusal as `{ "error": ... }` text without
 * setting isError, so the refusal is read from the text.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../../src/server.js";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/simple.orm.yaml");
// simple.orm.yaml has an annotation and this one a population, so each
// option the notice could leave out changes export_model's DDL for one.
const POPULATED = resolve(PKG_ROOT, "../learn/tutorials/order-fulfillment/models/step-04.orm.yaml");
const NOTICE = /DEPRECATED: Use export_model with format='([^']+)'/;
const OPTIONS = /with format='[^']+' and options (\{[^}]*\})/;

/** export_model's refusal message, when the text is one. */
function refusalIn(text: string): unknown {
  try {
    return (JSON.parse(text) as { error?: unknown; }).error;
  } catch {
    return undefined; // an artifact, not a JSON refusal
  }
}

let client: Client;
let deprecated: string[];
let replacements: Record<string, string>;
let descriptions: Record<string, string>;

beforeAll(async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "deprecations-test", version: "0.0.0" });
  await Promise.all([client.connect(clientTransport), createServer().connect(serverTransport)]);
  const { tools } = await client.listTools();
  // Every notice, however worded, so one NOTICE does not read is not
  // skipped by the checks below.
  descriptions = Object.fromEntries(tools.map((t) => [t.name, t.description ?? ""]));
  deprecated = tools.filter((t) => /deprecated/i.test(t.description ?? "")).map((t) => t.name);
  replacements = Object.fromEntries(
    tools.flatMap((t) => {
      const format = NOTICE.exec(t.description ?? "")?.[1];
      return format === undefined ? [] : [[t.name, format]];
    }),
  );
});

afterAll(async () => {
  await client.close();
});

describe("deprecation notices", () => {
  it("are on generate_schema only; generate_diagram has no exporter to point at", () => {
    expect(deprecated).toEqual(["generate_schema"]);
    expect(replacements).toEqual({ generate_schema: "ddl" });
  });

  it("name a format export_model accepts", async () => {
    for (const [tool, format] of Object.entries(replacements)) {
      const result = await client.callTool({
        name: "export_model",
        arguments: { source: FIXTURE, format },
      });
      expect(result.isError, `${tool} -> export_model format '${format}'`).not.toBe(true);
      const text = (result.content as Array<{ text?: string; }>)[0]?.text ?? "";
      expect(refusalIn(text), `${tool} -> export_model format '${format}'`).toBeUndefined();
    }
  });

  it("for generate_schema, describe the call that returns its own DDL", async () => {
    const named = OPTIONS.exec(descriptions["generate_schema"] ?? "")?.[1];
    expect(named, descriptions["generate_schema"]).toBeDefined();
    const textOf = async (name: string, args: Record<string, unknown>) =>
      ((await client.callTool({ name, arguments: args })).content as Array<{ text?: string; }>)
        .map((c) => c.text ?? "");
    for (const source of [FIXTURE, POPULATED]) {
      const followed = await textOf("export_model", {
        source,
        format: "ddl",
        options: JSON.parse(named!) as Record<string, unknown>,
      });
      expect(followed, source).toEqual(await textOf("generate_schema", { source, format: "ddl" }));
    }
  });
});
