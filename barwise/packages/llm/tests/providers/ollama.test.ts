/**
 * Tests for the Ollama provider.
 *
 * The provider talks to Ollama's native `/api/chat` over `fetch`, so
 * these mock `fetch` itself rather than an SDK. That makes the request
 * body directly assertable, which matters: the two fields this
 * transport exists to send -- `num_ctx` and the native `format` -- are
 * exactly the ones the OpenAI-compatible endpoint could not express.
 *
 * Responses are newline-delimited JSON, one object per line, the last
 * carrying `done: true` with the stop reason and token counts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEYED_PROVIDERS } from "../../src/providers/detection.js";
import { extractJson, OllamaLlmClient } from "../../src/providers/ollama.js";

const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;

/** Build an NDJSON body from chunks, as Ollama streams it. */
function ndjson(lines: readonly Record<string, unknown>[]): Response {
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  return new Response(new TextEncoder().encode(text), { status: 200 });
}

/** A normal completion: some content, then a terminating chunk. */
function chatResponse(content: string, done: Record<string, unknown> = {}): Response {
  return ndjson([
    { message: { content }, done: false },
    {
      message: { content: "" },
      done: true,
      done_reason: "stop",
      prompt_eval_count: 120,
      eval_count: 45,
      ...done,
    },
  ]);
}

function lastRequestBody(): Record<string, unknown> {
  const call = fetchMock.mock.calls[0]!;
  return JSON.parse((call[1] as { body: string; }).body) as Record<string, unknown>;
}

beforeEach(() => {
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("OllamaLlmClient", () => {
  it("posts to the native chat endpoint, not the OpenAI-compatible one", async () => {
    // `/v1/chat/completions` cannot carry num_ctx; that is the whole
    // reason this provider does not use it.
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient();

    await client.complete({ systemPrompt: "sys", userMessage: "user" });

    expect(fetchMock.mock.calls[0]![0]).toBe("http://localhost:11434/api/chat");
  });

  it("honours a custom base url without doubling its slash", async () => {
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient({ baseUrl: "http://box:9999/" });

    await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(fetchMock.mock.calls[0]![0]).toBe("http://box:9999/api/chat");
  });

  it("returns the concatenated content and the reported counts", async () => {
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { message: { content: "hel" }, done: false },
        { message: { content: "lo" }, done: false },
        { message: { content: "" }, done: true, done_reason: "stop", eval_count: 7 },
      ]),
    );
    const client = new OllamaLlmClient();

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.content).toBe("hello");
    expect(result.usage?.completionTokens).toBe(7);
    expect(result.modelUsed).toBe("llama3.1");
  });

  it("reassembles a JSON line split across network chunks", async () => {
    // The failure this prevents only appears under load, which is
    // exactly when a long extraction runs: assuming every chunk
    // boundary lands on a newline works until it does not.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        controller.enqueue(enc.encode('{"message":{"content":"par'));
        controller.enqueue(enc.encode('tial"},"done":false}\n{"message":{"content":"!"},'));
        controller.enqueue(enc.encode('"done":true,"done_reason":"stop"}\n'));
        controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }));
    const client = new OllamaLlmClient();

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.content).toBe("partial!");
  });
});

describe("the context window", () => {
  it("is always sent, because Ollama's own default cannot hold the prompt", async () => {
    // 4,096 by default, against a ~4,540-token system prompt. Left
    // unset, the instructions are silently truncated and the model is
    // scored on a prompt it never saw.
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient();

    await client.complete({ systemPrompt: "s", userMessage: "u" });

    const options = lastRequestBody()["options"] as Record<string, unknown>;
    expect(options["num_ctx"]).toBeGreaterThanOrEqual(8192);
  });

  it("grows to cover a long prompt and its answer together", async () => {
    // num_ctx spans prompt *and* response, so a big output budget has
    // to widen the window too, not just num_predict.
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient();

    await client.complete({
      systemPrompt: "x".repeat(20_000),
      userMessage: "y".repeat(17_000),
      maxTokens: 41_600,
    });

    const options = lastRequestBody()["options"] as Record<string, unknown>;
    // ~11,100 input tokens with margin, plus 41,600 output.
    expect(options["num_ctx"]).toBeGreaterThan(52_000);
    expect(options["num_predict"]).toBe(41_600);
  });

  it("yields to an explicit window, for the machine that cannot afford the derived one", async () => {
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient({ contextWindow: 16_384 });

    await client.complete({ systemPrompt: "x".repeat(50_000), userMessage: "u" });

    const options = lastRequestBody()["options"] as Record<string, unknown>;
    expect(options["num_ctx"]).toBe(16_384);
  });
});

describe("structured output", () => {
  it("sends the schema in the native format field", async () => {
    // The native field takes the schema itself -- no json_schema
    // wrapper, no strict flag.
    fetchMock.mockResolvedValueOnce(chatResponse('{"a":1}'));
    const client = new OllamaLlmClient();
    const schema = { type: "object", properties: { a: { type: "number" } } };

    await client.complete({ systemPrompt: "s", userMessage: "u", responseSchema: schema });

    expect(lastRequestBody()["format"]).toEqual(schema);
  });

  it("omits format entirely for a plain text completion", async () => {
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient();

    await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(lastRequestBody()).not.toHaveProperty("format");
  });

  it("still strips a code fence, which some models add anyway", async () => {
    fetchMock.mockResolvedValueOnce(chatResponse('```json\n{"a":1}\n```'));
    const client = new OllamaLlmClient();

    const result = await client.complete({
      systemPrompt: "s",
      userMessage: "u",
      responseSchema: { type: "object" },
    });

    expect(result.content).toBe('{"a":1}');
  });
});

describe("stop reason", () => {
  it("reports a generation cut off at the token limit", async () => {
    // Ollama uses the same word as OpenAI: "length" when it hits
    // num_predict or exhausts the context.
    fetchMock.mockResolvedValueOnce(chatResponse("{", { done_reason: "length" }));
    const client = new OllamaLlmClient();

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.truncated).toBe(true);
    expect(result.stopReason).toBe("length");
  });

  it("does not mark a normal completion as truncated", async () => {
    fetchMock.mockResolvedValueOnce(chatResponse("done"));
    const client = new OllamaLlmClient();

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.truncated).toBe(false);
    expect(result.stopReason).toBe("stop");
  });

  it("treats an empty reason as no reason at all", async () => {
    // Ollama writes done_reason: "" on some paths. Reporting "" as a
    // stop reason is worse than reporting none: it looks like an answer.
    fetchMock.mockResolvedValueOnce(
      ndjson([{ message: { content: "x" }, done: true, done_reason: "" }]),
    );
    const client = new OllamaLlmClient();

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.stopReason).toBeUndefined();
    expect(result.truncated).toBeUndefined();
  });
});

describe("failures", () => {
  it("carries the HTTP status, so the retry classifier can judge it", async () => {
    // The eval lane reads `status` off the thrown error to separate a
    // model still loading from one that does not exist.
    fetchMock.mockResolvedValueOnce(
      new Response('{"error":"model not found"}', { status: 404, statusText: "Not Found" }),
    );
    const client = new OllamaLlmClient();

    await expect(client.complete({ systemPrompt: "s", userMessage: "u" }))
      .rejects.toMatchObject({ status: 404 });
  });

  it("includes the server's own message in the error", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('{"error":"model \\"llama9\\" not found"}', { status: 404 }),
    );
    const client = new OllamaLlmClient();

    await expect(client.complete({ systemPrompt: "s", userMessage: "u" }))
      .rejects.toThrow(/not found/);
  });
});

describe("extractJson", () => {
  it("strips json code fences", () => {
    expect(extractJson('```json\n{"a": 1}\n```')).toBe('{"a": 1}');
  });

  it("strips plain code fences", () => {
    expect(extractJson('```\n{"a": 1}\n```')).toBe('{"a": 1}');
  });

  it("returns input unchanged when no fences", () => {
    expect(extractJson('{"a": 1}')).toBe('{"a": 1}');
  });

  it("handles whitespace inside fences", () => {
    expect(extractJson('```json\n  {"a": 1}  \n```')).toBe('{"a": 1}');
  });

  it("handles empty content inside fences", () => {
    expect(extractJson("```\n\n```")).toBe("");
  });
});

// --- barwise-917: report what answered, not what was asked for ---
describe("OllamaLlmClient model attribution", () => {
  it("reports the tag the server answered under", async () => {
    // `/api/chat` echoes a tag, not a digest, so this narrows the
    // finding here rather than closing it: the value is still mutable.
    // Reading the server's answer is what stops the two diverging
    // silently, and the field was undeclared until now.
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { message: { content: "hi" }, model: "llama3.1:8b", done: false },
        { message: { content: "" }, model: "llama3.1:8b", done: true, done_reason: "stop" },
      ]),
    );
    const client = new OllamaLlmClient({ model: "llama3.1" });

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.modelUsed).toBe("llama3.1:8b");
  });

  it("falls back to the configured tag when the server reports none", async () => {
    fetchMock.mockResolvedValueOnce(chatResponse("hi"));
    const client = new OllamaLlmClient({ model: "llama3.1" });

    const result = await client.complete({ systemPrompt: "s", userMessage: "u" });

    expect(result.modelUsed).toBe("llama3.1");
  });
});

describe("OllamaLlmClient when the server cannot be reached", () => {
  // fetch's own error for this is a bare "fetch failed", and Ollama is
  // what auto-detection falls back to with no key set: the first error a
  // new user meets (barwise-ckt).
  function refused(): TypeError {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434"), {
      code: "ECONNREFUSED",
    });
    return new TypeError("fetch failed", { cause });
  }

  it("names the URL it tried and the variables that pick another provider", async () => {
    const original = refused();
    fetchMock.mockRejectedValueOnce(original);
    const client = new OllamaLlmClient();

    const error = await client.complete({ systemPrompt: "s", userMessage: "u" }).then(
      () => undefined,
      (e: unknown) => e as Error,
    );

    expect(error?.message).toBe(
      "Could not reach Ollama at http://localhost:11434 (fetch failed: ECONNREFUSED). "
        + "Start Ollama at that address. To use another provider, set ANTHROPIC_API_KEY "
        + "or OPENAI_API_KEY; with no provider named, the first one set is used.",
    );
    expect(error?.cause).toBe(original);
  });

  it("names a configured base url", async () => {
    fetchMock.mockRejectedValueOnce(refused());
    const client = new OllamaLlmClient({ baseUrl: "http://box:9999/" });

    await expect(client.complete({ systemPrompt: "s", userMessage: "u" })).rejects.toThrow(
      "Could not reach Ollama at http://box:9999 (fetch failed: ECONNREFUSED)",
    );
  });

  it.each([
    "ECONNREFUSED",
    "ENOTFOUND",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "EAI_AGAIN",
    "UND_ERR_CONNECT_TIMEOUT",
  ])("tells the user to start Ollama when the cause is %s: nothing answered", async (code) => {
    const cause = Object.assign(new Error(`connect ${code}`), { code });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed", { cause }));

    await expect(
      new OllamaLlmClient().complete({ systemPrompt: "s", userMessage: "u" }),
    ).rejects.toThrow(
      `Could not reach Ollama at http://localhost:11434 (fetch failed: ${code}). `
        + "Start Ollama at that address.",
    );
  });

  it.each(["ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", undefined])(
    "does not tell the user to start Ollama when the cause is %s",
    async (code) => {
      // A connection that opened and dropped means Ollama was running.
      const cause = Object.assign(new Error("other side closed"), code ? { code } : {});
      fetchMock.mockRejectedValueOnce(new TypeError("fetch failed", { cause }));

      const error = await new OllamaLlmClient()
        .complete({ systemPrompt: "s", userMessage: "u" })
        .then(() => undefined, (e: unknown) => e as Error);

      expect(error?.message).toBe(
        `The request to Ollama at http://localhost:11434 failed (fetch failed${
          code ? `: ${code}` : ""
        }).`,
      );
    },
  );

  it.each(["localhost:11434", "ftp://box"])(
    "says a base url %s is not an http address, not that Ollama is down",
    async (baseUrl) => {
      // Starting Ollama would not fix it. Real fetch, which reports
      // these as a bare "fetch failed" with cause "unknown scheme".
      globalThis.fetch = realFetch;
      const error = await new OllamaLlmClient({ baseUrl })
        .complete({ systemPrompt: "s", userMessage: "u" })
        .then(() => undefined, (e: unknown) => e as Error);

      expect(error?.message).toBe(
        `Ollama's base URL ${baseUrl} is not an http or https address (unknown scheme).`,
      );
    },
  );

  it("says an http base url that does not parse is not a valid URL", async () => {
    globalThis.fetch = realFetch;
    const error = await new OllamaLlmClient({ baseUrl: "http://bad host:1" })
      .complete({ systemPrompt: "s", userMessage: "u" })
      .then(() => undefined, (e: unknown) => e as Error);

    expect(error?.message).toBe(
      "Ollama's base URL http://bad host:1 is not a valid URL (Invalid URL).",
    );
  });

  it.each([
    ["http://user:s3cret@box:11434", "http://box:11434"],
    ["http://user:s3@cret@box:11434", "http://box:11434"],
    ["user:s3cret@localhost:11434", "localhost:11434"],
  ])("keeps the credentials in %s out of the error", async (baseUrl, shown) => {
    // The message reaches stderr, MCP responses and the call log, and
    // fetch's own error, which would be the cause, repeats the URL.
    globalThis.fetch = realFetch;
    const error = await new OllamaLlmClient({ baseUrl })
      .complete({ systemPrompt: "s", userMessage: "u" })
      .then(() => undefined, (e: unknown) => e as Error);

    expect(error?.message).toBe(
      `Ollama's base URL ${shown} carries a user name or password, `
        + "which this client cannot send.",
    );
    expect(error?.cause).toBeUndefined();
  });

  it("reads past leading whitespace as URL parsing does", async () => {
    fetchMock.mockRejectedValueOnce(refused());
    await expect(
      new OllamaLlmClient({ baseUrl: " http://box:9999" })
        .complete({ systemPrompt: "s", userMessage: "u" }),
    ).rejects.toThrow("Could not reach Ollama at  http://box:9999 (fetch failed: ECONNREFUSED)");
  });

  it("names the variables auto-detection reads, from the list it reads them from", async () => {
    // detection.test.ts pins that each of these does pick a provider.
    fetchMock.mockRejectedValueOnce(refused());
    const error = await new OllamaLlmClient()
      .complete({ systemPrompt: "s", userMessage: "u" })
      .then(() => undefined, (e: unknown) => e as Error);

    expect(error?.message.match(/\b[A-Z]+_API_KEY\b/g)).toEqual(
      KEYED_PROVIDERS.map((p) => p.variable),
    );
  });

  it("reads the code from the error a real refused connection gives", async () => {
    // The mocks above assume undici's shape: a TypeError whose cause has
    // the code. This checks the shape against a port nothing listens on.
    globalThis.fetch = realFetch;
    const { createServer } = await import("node:net");
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number; };
    await new Promise<void>((done) => server.close(() => done()));
    const client = new OllamaLlmClient({ baseUrl: `http://127.0.0.1:${port}` });

    await expect(client.complete({ systemPrompt: "s", userMessage: "u" })).rejects.toThrow(
      `Could not reach Ollama at http://127.0.0.1:${port} (fetch failed: ECONNREFUSED)`,
    );
  });
});
