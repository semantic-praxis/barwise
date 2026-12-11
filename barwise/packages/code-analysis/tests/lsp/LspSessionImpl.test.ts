/**
 * The typed session over the JSON-RPC transport, against a fake server
 * (barwise-914): what each LSP method sends, and how it reads the shapes a
 * server may answer with.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LspJsonRpc } from "../../src/lsp/LspJsonRpc.js";
import { LspSessionImpl } from "../../src/lsp/LspSession.impl.js";
import { FakeChild } from "./fakeChild.js";

const URI = "file:///repo/src/order.ts";
const LOC = {
  uri: URI,
  range: { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } },
};
const ITEM = { name: "place", kind: 6, uri: URI, range: LOC.range, selectionRange: LOC.range };

/** A session whose server answers by method; the requests it got are recorded. */
function session(answers: Record<string, unknown>) {
  const child = new FakeChild();
  const asked: { method: string; params: unknown; }[] = [];
  child.serve((method, params) => {
    asked.push({ method, params });
    return method in answers ? answers[method] : new Error(`unhandled ${method}`);
  });
  return { child, asked, lsp: new LspSessionImpl(new LspJsonRpc(child.asChildProcess())) };
}

describe("LspSessionImpl", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for a document's symbols, and reads none as an empty list", async () => {
    const { lsp, asked } = session({ "textDocument/documentSymbol": null });
    await expect(lsp.documentSymbols(URI)).resolves.toEqual([]);
    expect(asked).toEqual([
      { method: "textDocument/documentSymbol", params: { textDocument: { uri: URI } } },
    ]);
  });

  it("returns the symbols a server lists", async () => {
    const symbols = [{ name: "Order", kind: 5, range: LOC.range, selectionRange: LOC.range }];
    const { lsp } = session({ "textDocument/documentSymbol": symbols });
    await expect(lsp.documentSymbols(URI)).resolves.toEqual(symbols);
  });

  it("reads a type definition given as one location, a list, or nothing", async () => {
    for (const [answer, expected] of [[LOC, [LOC]], [[LOC, LOC], [LOC, LOC]], [null, []]]) {
      const { lsp, asked } = session({ "textDocument/typeDefinition": answer });
      await expect(lsp.typeDefinition(URI, 4, 9)).resolves.toEqual(expected);
      expect(asked[0]!.params).toEqual({
        textDocument: { uri: URI },
        position: { line: 4, character: 9 },
      });
    }
  });

  it("asks for references without the declaration", async () => {
    const { lsp, asked } = session({ "textDocument/references": [LOC] });
    await expect(lsp.references(URI, 1, 2)).resolves.toEqual([LOC]);
    expect(asked[0]!.params).toEqual({
      textDocument: { uri: URI },
      position: { line: 1, character: 2 },
      context: { includeDeclaration: false },
    });
  });

  it("reads hover text, and no hover as null", async () => {
    const hover = { contents: { kind: "markdown", value: "class Order" } };
    await expect(session({ "textDocument/hover": hover }).lsp.hover(URI, 0, 0)).resolves.toEqual(
      hover,
    );
    await expect(session({ "textDocument/hover": null }).lsp.hover(URI, 0, 0)).resolves.toBeNull();
  });

  it("returns the callers of the first call-hierarchy item", async () => {
    const caller = { ...ITEM, name: "checkout" };
    const { lsp, asked } = session({
      "textDocument/prepareCallHierarchy": [ITEM, { ...ITEM, name: "other" }],
      "callHierarchy/incomingCalls": [{ from: caller, fromRanges: [] }],
    });
    await expect(lsp.callHierarchy(URI, 1, 2)).resolves.toEqual([caller]);
    expect(asked[1]).toEqual({ method: "callHierarchy/incomingCalls", params: { item: ITEM } });
  });

  it("returns no callers when nothing is prepared, or the server lacks call hierarchy", async () => {
    const empty = session({ "textDocument/prepareCallHierarchy": null });
    await expect(empty.lsp.callHierarchy(URI, 1, 2)).resolves.toEqual([]);
    expect(empty.asked.map((a) => a.method)).toEqual(["textDocument/prepareCallHierarchy"]);
    await expect(session({}).lsp.callHierarchy(URI, 1, 2)).resolves.toEqual([]);
    const noCalls = session({
      "textDocument/prepareCallHierarchy": [ITEM],
      "callHierarchy/incomingCalls": null,
    });
    await expect(noCalls.lsp.callHierarchy(URI, 1, 2)).resolves.toEqual([]);
  });

  it("searches workspace symbols, and reads none as an empty list", async () => {
    const found = [{ name: "Order", kind: 5, location: LOC }];
    const { lsp, asked } = session({ "workspace/symbol": found });
    await expect(lsp.workspaceSymbols("Ord")).resolves.toEqual(found);
    expect(asked[0]).toEqual({ method: "workspace/symbol", params: { query: "Ord" } });
    await expect(session({ "workspace/symbol": null }).lsp.workspaceSymbols("x")).resolves
      .toEqual([]);
  });

  it("stops with the shutdown handshake, then closes, and refuses further calls", async () => {
    const { lsp, child } = session({ shutdown: null });
    await lsp.stop();
    expect(child.sent().map((m) => m["method"] ?? "(response)")).toEqual(["shutdown", "exit"]);
    expect(child.killed).toBe(true);
    await expect(lsp.documentSymbols(URI)).rejects.toThrow("LSP session has been stopped");
    // A second stop sends nothing more.
    await lsp.stop();
    expect(child.sent()).toHaveLength(2);
  });

  it("stops a server that never answers the shutdown, after a bounded wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const child = new FakeChild();
    const lsp = new LspSessionImpl(new LspJsonRpc(child.asChildProcess()));
    let done = false;
    const stopping = lsp.stop().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(child.sent().map((m) => m["method"])).toEqual(["shutdown"]);
    expect(child.killed).toBe(true);
  });

  it("gives an answering server a moment to exit, and leaves no timer behind", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { lsp, child } = session({ shutdown: null });
    const stopping = lsp.stop();
    await vi.advanceTimersByTimeAsync(499);
    expect(child.killed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await stopping;
    expect(child.killed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still closes when the server refuses the shutdown", async () => {
    const { lsp, child } = session({});
    await lsp.stop();
    expect(child.sent().map((m) => m["method"])).toEqual(["shutdown"]);
    expect(child.killed).toBe(true);
  });
});
