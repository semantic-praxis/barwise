/**
 * A stand-in for a language server's ChildProcess: three PassThrough
 * streams and the `exit` event, which is all LspJsonRpc touches
 * (barwise-914). `serve` answers each framed request the client writes, so
 * the transport and the session above it run end to end with no process.
 */
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

/** A message framed as the LSP base protocol frames it. */
export function frame(message: unknown): string {
  const json = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
}

/** Splits what the client wrote into its framed messages, checking each length. */
export function unframe(written: string): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [];
  let rest = Buffer.from(written, "utf8");
  while (rest.length > 0) {
    const text = rest.toString("utf8");
    const end = text.indexOf("\r\n\r\n");
    const length = Number(/^Content-Length: (\d+)$/.exec(text.slice(0, end))![1]);
    const start = Buffer.byteLength(text.slice(0, end + 4), "utf8");
    messages.push(JSON.parse(rest.subarray(start, start + length).toString("utf8")));
    rest = rest.subarray(start + length);
  }
  return messages;
}

export class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  private written = "";

  constructor() {
    super();
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (chunk: string) => {
      this.written += chunk;
    });
  }

  kill(): boolean {
    this.killed = true;
    return true;
  }

  /** Everything the client has written so far, as messages. */
  sent(): Record<string, unknown>[] {
    return unframe(this.written);
  }

  /** Writes raw bytes or text to the client, as the server's stdout. */
  reply(data: string | Buffer): void {
    this.stdout.write(data);
  }

  /**
   * Answers every request the client sends with `answer(method, params)`:
   * a value is its result, an Error its error response.
   */
  serve(answer: (method: string, params: unknown) => unknown): void {
    let seen = 0;
    this.stdin.on("data", () => {
      const all = this.sent();
      for (const m of all.slice(seen)) {
        if (!("id" in m)) continue;
        const out = answer(m["method"] as string, m["params"]);
        this.reply(frame(
          out instanceof Error
            ? { jsonrpc: "2.0", id: m["id"], error: { code: -32601, message: out.message } }
            : { jsonrpc: "2.0", id: m["id"], result: out },
        ));
      }
      seen = all.length;
    });
  }

  asChildProcess(): ChildProcess {
    return this as unknown as ChildProcess;
  }
}

/** Lets stream events written so far reach their listeners. */
export const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
