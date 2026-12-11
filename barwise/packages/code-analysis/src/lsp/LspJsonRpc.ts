/**
 * JSON-RPC transport layer for LSP communication over stdio.
 *
 * Implements the LSP base protocol: Content-Length header framing over
 * stdin/stdout with JSON-RPC 2.0 message format.
 */

import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

/**
 * A pending JSON-RPC request waiting for a response.
 */
interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * JSON-RPC 2.0 transport over stdio for LSP communication.
 *
 * Handles message framing (Content-Length headers), request/response
 * correlation, and notification dispatch.
 *
 * Events: `notification` ({ method, params }), `exit` (the exit code),
 * `stderr` (text the server wrote there), `malformed` (the start of a
 * body that is not a JSON object) and `fault` (an exception thrown by a
 * listener of any of the others, or while handling one message; the
 * messages after it are still read). None of them is `error`: an `error` event with no
 * listener throws, and thrown inside a stream's data handler it is an
 * uncaught exception that ends the process. Language servers write logs to
 * stderr as a matter of course, so that was a crash waiting on the first
 * line of output (found testing this class, barwise-914).
 */
export class LspJsonRpc extends EventEmitter {
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private buffer = "";
  private contentLength = -1;
  private readonly process: ChildProcess;
  /** Set once the server has exited or the connection is closed. */
  private ended: Error | null = null;

  constructor(process: ChildProcess) {
    super();
    this.process = process;

    if (!process.stdout || !process.stdin) {
      throw new Error("Child process must have stdio pipes");
    }

    process.stdout.setEncoding("utf8");
    process.stdout.on("data", (data: string) => this.onData(data));
    // Decoded by the stream, so a character split across chunks arrives whole.
    process.stderr?.setEncoding("utf8");
    process.stderr?.on("data", (data: string) => {
      this.tell("stderr", data);
    });
    // Writing to a server that has gone emits EPIPE here, and an unheard
    // "error" event on a stream is an uncaught exception.
    process.stdin.on("error", (err: Error) => {
      this.end(new Error(`LSP server input failed: ${err.message}`));
    });
    process.on("exit", (code) => {
      this.end(new Error(`LSP server exited with code ${code}`));
      this.tell("exit", code);
    });
  }

  /**
   * Send a JSON-RPC request and wait for the response.
   */
  async sendRequest(method: string, params?: unknown): Promise<unknown> {
    // Nothing would ever answer, so the promise would never settle.
    if (this.ended) throw new Error(this.ended.message, { cause: this.ended });
    const id = this.nextId++;
    const message = { jsonrpc: "2.0", id, method, params };

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sendMessage(message);
    });
  }

  /**
   * Send a JSON-RPC notification (no response expected).
   */
  sendNotification(method: string, params?: unknown): void {
    // Nothing is listening once the connection has ended.
    if (this.ended) return;
    const message = { jsonrpc: "2.0", method, params };
    this.sendMessage(message);
  }

  /**
   * Close the connection and reject all pending requests.
   */
  close(): void {
    this.end(new Error("Connection closed"));
    this.process.stdin?.end();
    this.process.kill();
  }

  private sendMessage(message: Record<string, unknown>): void {
    const json = JSON.stringify(message);
    const header = `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n`;
    this.process.stdin?.write(header + json);
  }

  /**
   * Parse incoming data using the LSP base protocol framing.
   */
  private onData(data: string): void {
    this.buffer += data;

    while (true) {
      if (this.contentLength === -1) {
        // Look for Content-Length header
        const headerEnd = this.buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) break;

        const header = this.buffer.substring(0, headerEnd);
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) {
          // Skip malformed header
          this.buffer = this.buffer.substring(headerEnd + 4);
          continue;
        }

        this.contentLength = parseInt(match[1]!, 10);
        this.buffer = this.buffer.substring(headerEnd + 4);
      }

      // Check if we have enough data for the body
      const bodyBytes = Buffer.byteLength(this.buffer.substring(0, this.contentLength), "utf8");
      if (bodyBytes < this.contentLength) break;

      // Extract the body based on content length
      // Note: contentLength is in bytes, but we need to handle the string correctly
      const body = this.extractBody(this.contentLength);
      this.contentLength = -1;

      // A body that parses to something other than an object is malformed too;
      // an exception while handling a good one is a fault, not malformed.
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        message = undefined;
      }
      if (typeof message !== "object" || message === null || Array.isArray(message)) {
        this.tell("malformed", body.substring(0, 200));
        continue;
      }
      try {
        this.handleMessage(message as Record<string, unknown>);
      } catch (err) {
        this.tell("fault", err);
      }
    }
  }

  /**
   * Extract exactly `byteLength` bytes from the buffer as a string.
   */
  private extractBody(byteLength: number): string {
    // Convert buffer to a Buffer to handle byte-level extraction
    const buf = Buffer.from(this.buffer, "utf8");
    const bodyBuf = buf.subarray(0, byteLength);
    const body = bodyBuf.toString("utf8");
    this.buffer = buf.subarray(byteLength).toString("utf8");
    return body;
  }

  private handleMessage(message: Record<string, unknown>): void {
    if ("id" in message && !("method" in message) && !("error" in message)) {
      // Response to a request. A result of undefined loses its key when a
      // JavaScript server serializes it, so a bare id is a null result.
      const id = message["id"] as number;
      const pending = this.pending.get(id);
      if (pending) {
        this.pending.delete(id);
        pending.resolve(message["result"] ?? null);
      }
    } else if ("id" in message && "error" in message) {
      // Error response
      const id = message["id"] as number;
      const pending = this.pending.get(id);
      if (pending) {
        this.pending.delete(id);
        const err = (message["error"] ?? {}) as { message?: string; code?: number; };
        pending.reject(new Error(`LSP error ${err.code}: ${err.message}`));
      }
    } else if ("method" in message && !("id" in message)) {
      // Notification from server (no id = notification)
      this.tell("notification", {
        method: message["method"],
        params: message["params"],
      });
    } else if ("method" in message && "id" in message) {
      // Server-initiated request (e.g., window/showMessage)
      // Respond with null result
      this.sendMessage({
        jsonrpc: "2.0",
        id: message["id"],
        result: null,
      });
    }
  }

  /**
   * Emits to listeners, and reports what one throws as a `fault` rather
   * than letting it escape a stream or process handler, where it would be
   * an uncaught exception. A `fault` listener that itself throws has
   * nowhere left to report to, so that exception is dropped.
   */
  private tell(event: string, ...args: unknown[]): void {
    try {
      this.emit(event, ...args);
    } catch (err) {
      if (event !== "fault") this.tell("fault", err);
    }
  }

  private end(error: Error): void {
    this.ended ??= error;
    this.rejectAll(error);
  }

  private rejectAll(error: Error): void {
    for (const [, pending] of this.pending) {
      pending.reject(error);
    }
    this.pending.clear();
  }
}
