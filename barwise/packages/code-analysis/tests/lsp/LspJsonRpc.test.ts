/**
 * The LSP base protocol over a fake child process (barwise-914): framing,
 * request and response correlation, notifications, server requests, and
 * what happens when the server misbehaves or goes away. Before this file
 * the transport was reachable only by spawning a real language server, so
 * nothing tested it.
 */
import type { ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";
import { LspJsonRpc } from "../../src/lsp/LspJsonRpc.js";
import { FakeChild, frame, settle } from "./fakeChild.js";

function connect() {
  const child = new FakeChild();
  return { child, rpc: new LspJsonRpc(child.asChildProcess()) };
}

describe("LspJsonRpc", () => {
  it("refuses a child process without stdio pipes", () => {
    const bare = Object.assign(new FakeChild(), { stdout: null }) as unknown as ChildProcess;
    expect(() => new LspJsonRpc(bare)).toThrow("Child process must have stdio pipes");
  });

  it("frames a request with its length in bytes, not characters", async () => {
    const { child, rpc } = connect();
    void rpc.sendRequest("workspace/symbol", { query: "Größe" });
    await settle();
    expect(child.sent()).toEqual([
      { jsonrpc: "2.0", id: 1, method: "workspace/symbol", params: { query: "Größe" } },
    ]);
  });

  it("resolves each request with the response carrying its id, in any order", async () => {
    const { child, rpc } = connect();
    const first = rpc.sendRequest("a");
    const second = rpc.sendRequest("b");
    child.reply(frame({ jsonrpc: "2.0", id: 2, result: "two" }));
    child.reply(frame({ jsonrpc: "2.0", id: 1, result: "one" }));
    await expect(first).resolves.toBe("one");
    await expect(second).resolves.toBe("two");
  });

  it("resolves a request whose result is null", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("textDocument/hover");
    child.reply(frame({ jsonrpc: "2.0", id: 1, result: null }));
    await expect(pending).resolves.toBeNull();
  });

  it("reads a message split across chunks, including inside a multi-byte character", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    const bytes = Buffer.from(frame({ jsonrpc: "2.0", id: 1, result: "Größe" }), "utf8");
    const cut = bytes.indexOf(Buffer.from("ö", "utf8")) + 1;
    for (const part of [bytes.subarray(0, 10), bytes.subarray(10, cut), bytes.subarray(cut)]) {
      child.reply(part);
      await settle();
    }
    await expect(pending).resolves.toBe("Größe");
  });

  it("reads two messages that arrive in one chunk", async () => {
    const { child, rpc } = connect();
    const a = rpc.sendRequest("a");
    const b = rpc.sendRequest("b");
    child.reply(
      frame({ jsonrpc: "2.0", id: 1, result: "ä" }) + frame({ jsonrpc: "2.0", id: 2, result: 2 }),
    );
    await expect(a).resolves.toBe("ä");
    await expect(b).resolves.toBe(2);
  });

  it("rejects a request answered with an error, giving the code and message", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("textDocument/prepareCallHierarchy");
    child.reply(
      frame({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "no such method" } }),
    );
    await expect(pending).rejects.toThrow("LSP error -32601: no such method");
  });

  it("ignores a response to an id it never sent", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.reply(frame({ jsonrpc: "2.0", id: 7, result: "stray" }));
    child.reply(frame({ jsonrpc: "2.0", id: 7, error: { code: 1, message: "stray" } }));
    child.reply(frame({ jsonrpc: "2.0", id: 1, result: "mine" }));
    await expect(pending).resolves.toBe("mine");
  });

  it("emits a server notification with its method and params", async () => {
    const { child, rpc } = connect();
    const seen: unknown[] = [];
    rpc.on("notification", (n) => seen.push(n));
    child.reply(frame({ jsonrpc: "2.0", method: "window/logMessage", params: { message: "hi" } }));
    await settle();
    expect(seen).toEqual([{ method: "window/logMessage", params: { message: "hi" } }]);
  });

  it("reports a listener's exception as a fault, not malformed, and reads on", async () => {
    const { child, rpc } = connect();
    const problems: string[] = [];
    const faults: unknown[] = [];
    rpc.on("malformed", (text: string) => problems.push(text));
    rpc.on("fault", (err: unknown) => faults.push(err));
    rpc.on("notification", () => {
      throw new Error("listener fault");
    });
    const pending = rpc.sendRequest("a");
    child.reply(
      frame({ jsonrpc: "2.0", method: "window/logMessage" })
        + frame({ jsonrpc: "2.0", id: 1, result: "after" }),
    );
    await expect(pending).resolves.toBe("after");
    expect(faults).toEqual([new Error("listener fault")]);
    expect(problems).toEqual([]);
  });

  it("reports what any listener throws as a fault, and drops a fault listener's own", async () => {
    const { child, rpc } = connect();
    const faults: string[] = [];
    for (const event of ["stderr", "malformed", "exit"]) {
      rpc.on(event, () => {
        throw new Error(`${event} listener`);
      });
    }
    rpc.on("fault", (err: Error) => faults.push(err.message));
    rpc.on("fault", () => {
      throw new Error("fault listener");
    });
    const pending = rpc.sendRequest("a");
    child.stderr.write("log line\n");
    child.reply("Content-Length: 5\r\n\r\n{oops" + frame({ jsonrpc: "2.0", id: 1, result: "ok" }));
    await expect(pending).resolves.toBe("ok");
    child.emit("exit", 0);
    await settle();
    expect(faults).toEqual(["stderr listener", "malformed listener", "exit listener"]);
  });

  it("rejects a request answered with an empty error", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.reply(frame({ jsonrpc: "2.0", id: 1, error: null }));
    await expect(pending).rejects.toThrow("LSP error undefined: undefined");
  });

  it("reads a response with an id and no result as a null result", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.reply(frame({ jsonrpc: "2.0", id: 1 }));
    await expect(pending).resolves.toBeNull();
  });

  it("answers a server's own request with a null result", async () => {
    const { child } = connect();
    child.reply(frame({ jsonrpc: "2.0", id: 40, method: "window/workDoneProgress/create" }));
    await settle();
    expect(child.sent()).toEqual([{ jsonrpc: "2.0", id: 40, result: null }]);
  });

  it("skips a header with no Content-Length and reads the message after it", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.reply("X-Junk: 1\r\n\r\n" + frame({ jsonrpc: "2.0", id: 1, result: "after" }));
    await expect(pending).resolves.toBe("after");
  });

  it("survives a body that is not JSON, reporting it, and reads the next message", async () => {
    const { child, rpc } = connect();
    const problems: string[] = [];
    rpc.on("malformed", (text: string) => problems.push(text));
    const pending = rpc.sendRequest("a");
    child.reply("Content-Length: 5\r\n\r\n{oops" + frame({ jsonrpc: "2.0", id: 1, result: "ok" }));
    await expect(pending).resolves.toBe("ok");
    expect(problems).toEqual(["{oops"]);
  });

  it("reports a body that is JSON but not an object as malformed, and reads on", async () => {
    const { child, rpc } = connect();
    const problems: string[] = [];
    rpc.on("malformed", (text: string) => problems.push(text));
    const pending = rpc.sendRequest("a");
    child.reply(
      "Content-Length: 4\r\n\r\nnull" + "Content-Length: 2\r\n\r\n42"
        + "Content-Length: 3\r\n\r\n[1]" + frame({ jsonrpc: "2.0", id: 1, result: "ok" }),
    );
    await expect(pending).resolves.toBe("ok");
    expect(problems).toEqual(["null", "42", "[1]"]);
  });

  it("survives a body that is not JSON when nothing listens", async () => {
    // An "error" event with no listener throws inside the stream's data
    // handler, which is an uncaught exception that ends the process.
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.reply("Content-Length: 5\r\n\r\n{oops" + frame({ jsonrpc: "2.0", id: 1, result: "ok" }));
    await expect(pending).resolves.toBe("ok");
  });

  it("passes the server's stderr on as text, and survives it when nothing listens", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.stderr.write("tsserver: starting\n");
    await settle();
    const lines: string[] = [];
    rpc.on("stderr", (text: string) => lines.push(text));
    child.stderr.write("tsserver: ready\n");
    await settle();
    expect(lines).toEqual(["tsserver: ready\n"]);
    // A character split across two chunks arrives whole.
    const bytes = Buffer.from("Größe\n", "utf8");
    child.stderr.write(bytes.subarray(0, 3));
    child.stderr.write(bytes.subarray(3));
    await settle();
    expect(lines.slice(1).join("")).toBe("Größe\n");
    child.reply(frame({ jsonrpc: "2.0", id: 1, result: "still here" }));
    await expect(pending).resolves.toBe("still here");
  });

  it("rejects every outstanding request when the server exits, and says so", async () => {
    const { child, rpc } = connect();
    const codes: unknown[] = [];
    rpc.on("exit", (code) => codes.push(code));
    const a = rpc.sendRequest("a");
    const b = rpc.sendRequest("b");
    child.emit("exit", 3);
    await expect(a).rejects.toThrow("LSP server exited with code 3");
    await expect(b).rejects.toThrow("LSP server exited with code 3");
    expect(codes).toEqual([3]);
  });

  it("rejects a request made after the server exited, rather than leaving it unsettled", async () => {
    const { child, rpc } = connect();
    child.emit("exit", 1);
    await expect(rpc.sendRequest("shutdown")).rejects.toThrow("LSP server exited with code 1");
    rpc.sendNotification("exit");
    await settle();
    expect(child.sent()).toEqual([]);
    // Each refusal is its own error, carrying the cause it shares.
    const first = (await rpc.sendRequest("a").catch((e: unknown) => e)) as Error;
    const second = (await rpc.sendRequest("b").catch((e: unknown) => e)) as Error;
    expect(first).not.toBe(second);
    expect(first.cause).toBeInstanceOf(Error);
    expect(first.cause).toBe(second.cause);
    // Closing afterwards keeps the first cause, which says more.
    rpc.close();
    await expect(rpc.sendRequest("x")).rejects.toThrow("LSP server exited with code 1");
  });

  it("ends the connection when writing to the server fails", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    child.stdin.emit("error", new Error("write EPIPE"));
    await expect(pending).rejects.toThrow("LSP server input failed: write EPIPE");
    await expect(rpc.sendRequest("b")).rejects.toThrow("LSP server input failed: write EPIPE");
  });

  it("on close, rejects what is outstanding, ends stdin and kills the process", async () => {
    const { child, rpc } = connect();
    const pending = rpc.sendRequest("a");
    rpc.close();
    await expect(pending).rejects.toThrow("Connection closed");
    await expect(rpc.sendRequest("b")).rejects.toThrow("Connection closed");
    expect(child.stdin.writableEnded).toBe(true);
    expect(child.killed).toBe(true);
  });

  it("sends a notification with no id", async () => {
    const { child, rpc } = connect();
    rpc.sendNotification("initialized", {});
    await settle();
    expect(child.sent()).toEqual([{ jsonrpc: "2.0", method: "initialized", params: {} }]);
  });
});
