/**
 * Ollama provider for the LlmClient interface.
 *
 * Talks to Ollama's native `/api/chat` over `fetch`, not to its
 * OpenAI-compatible `/v1` endpoint. Two things the compatible endpoint
 * cannot express, and both of them are load-bearing here:
 *
 * - **Context window.** Ollama defaults to a 4,096-token context and
 *   silently drops whatever does not fit. The extraction system prompt
 *   alone is about 4,540 tokens, so on the default the *instructions*
 *   are truncated before the transcript is read, and the model is then
 *   scored on a prompt it never saw. `num_ctx` is the only fix, and
 *   Ollama's own docs say the OpenAI API has no way to set it:
 *   the documented workarounds are a Modelfile or a server-wide
 *   `OLLAMA_CONTEXT_LENGTH`, neither reachable from a library.
 * - **Structured output.** The native `format` field takes a JSON
 *   Schema directly, where the compatible endpoint needs the
 *   `response_format.json_schema` wrapper and its `strict` flag.
 *
 * Every call streams, for the same reason the Anthropic provider does
 * and more acutely: a local model generating tens of thousands of
 * tokens can run for many minutes, and a non-streaming request sends
 * no headers until it finishes -- straight past Node's 300-second
 * header timeout. Nothing renders these tokens; streaming is purely
 * what keeps a long generation from failing as a timeout.
 *
 * No SDK, so nothing to import lazily: `fetch` is in Node core. This
 * provider is therefore the one that adds no dependency at all.
 */

import { suggestContextWindow } from "../budget.js";
import type { CompletionRequest, CompletionResponse, LlmClient } from "../LlmClient.js";
import { KEYED_PROVIDERS } from "./detection.js";
import { describeOpenAiStop } from "./stopReason.js";

export interface OllamaClientOptions {
  /** Ollama server URL. Defaults to "http://localhost:11434". */
  readonly baseUrl?: string;
  /** Model to use. Defaults to "llama3.1". */
  readonly model?: string;
  /** Maximum tokens for the response. Defaults to 8192. */
  readonly maxTokens?: number;
  /**
   * Context window in tokens (`num_ctx`), covering prompt *and*
   * response together.
   *
   * Omitted, one is derived per call from the prompt's own length plus
   * the output budget. Set it when the model or the machine cannot
   * afford the derived size -- a large window costs memory, and Ollama
   * will happily try to allocate one the hardware cannot hold.
   */
  readonly contextWindow?: number;
}

/** The subset of Ollama's `/api/chat` response this provider reads. */
interface OllamaChatChunk {
  readonly message?: { readonly content?: string; };
  /**
   * The tag `/api/chat` echoes back. Undeclared until barwise-917, so
   * the field was unreadable even though the server sends it. It is the
   * tag the operator typed, not a digest -- Ollama resolves a tag to a
   * digest only through a separate `/api/show` call -- so this closes
   * the finding for the other two providers and narrows it here.
   */
  readonly model?: string;
  readonly done?: boolean;
  readonly done_reason?: string;
  readonly prompt_eval_count?: number;
  readonly eval_count?: number;
}

/**
 * Cause codes for a connection that never opened: nothing answered at the
 * address. Only these get the advice to start Ollama. A connection that
 * opened and then dropped (ECONNRESET, UND_ERR_SOCKET, a header timeout)
 * means Ollama was running, so that advice would send the user the
 * wrong way.
 */
const NOTHING_LISTENING = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * The error for a request that fetch rejected before any response.
 *
 * Ollama is what auto-detection falls back to with no key set, so this
 * is the first error a new user meets, and fetch's own text for it is a
 * bare "fetch failed" (barwise-ckt). For nothing listening it names the
 * URL that was tried and the variables that pick another provider.
 * fetch's text and the cause's code both stay in the message of every
 * network failure: the eval lane's retry classifier and the call log
 * read the message, and "fetch failed" is what makes a connection
 * failure retryable there, whatever its code.
 *
 * A base URL that is not an http or https address, or does not parse, is
 * the caller's mistake, which neither starting Ollama nor a retry fixes.
 * Its text gives the cause's own message, not "fetch failed", so the
 * classifier leaves it terminal. fetch reports some of these as a bare
 * "fetch failed" with cause "unknown scheme": `localhost:11434` parses
 * with `localhost:` as the scheme.
 *
 * A base URL with a user name or password before its host is reported
 * with that part cut, and without fetch's error as the cause: the text
 * reaches stderr, MCP responses and the call log, and fetch's own message
 * for it repeats the whole URL. fetch refuses such a URL whatever else is
 * wrong with it, so that is the one thing worth saying. The cut runs to
 * the last "@" before the path, as URL parsing does, so a password with
 * an "@" in it goes too.
 */
function requestError(baseUrl: string, error: unknown): Error {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = typeof cause === "object" && cause !== null && "code" in cause
      && typeof cause.code === "string"
    ? cause.code
    : undefined;
  const message = error instanceof Error ? error.message : String(error);
  const causeMessage = cause instanceof Error ? cause.message : message;
  const say = (text: string) => new Error(text, { cause: error });

  const withoutUserinfo = baseUrl.replace(/^(\s*[a-z][a-z0-9+.-]*:\/\/)?[^/]*@/i, "$1");
  if (withoutUserinfo !== baseUrl) {
    return new Error(
      `Ollama's base URL ${withoutUserinfo} carries a user name or password, `
        + "which this client cannot send.",
    );
  }
  if (!/^\s*https?:\/\//i.test(baseUrl)) {
    return say(`Ollama's base URL ${baseUrl} is not an http or https address (${causeMessage}).`);
  }
  if (code === "ERR_INVALID_URL") {
    return say(`Ollama's base URL ${baseUrl} is not a valid URL (${causeMessage}).`);
  }
  const detail = code ? `${message}: ${code}` : message;
  if (code !== undefined && NOTHING_LISTENING.has(code)) {
    const variables = KEYED_PROVIDERS.map((p) => p.variable).join(" or ");
    return say(
      `Could not reach Ollama at ${baseUrl} (${detail}). `
        + `Start Ollama at that address. To use another provider, set ${variables}; `
        + "with no provider named, the first one set is used.",
    );
  }
  return say(`The request to Ollama at ${baseUrl} failed (${detail}).`);
}

/**
 * LlmClient implementation using a local Ollama server.
 */
export class OllamaLlmClient implements LlmClient {
  readonly provider = "ollama";
  /** Resolved at construction, so a prompt variant can be chosen before the call. */
  readonly model: string;
  private readonly baseUrl: string;
  private readonly maxTokens: number;
  private readonly contextWindow?: number;

  constructor(options?: OllamaClientOptions) {
    this.baseUrl = (options?.baseUrl ?? "http://localhost:11434").replace(/\/+$/, "");
    this.model = options?.model ?? "llama3.1";
    this.maxTokens = options?.maxTokens ?? 8192;
    if (options?.contextWindow !== undefined) this.contextWindow = options.contextWindow;
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const numPredict = request.maxTokens ?? this.maxTokens;
    const numCtx = this.contextWindow
      ?? suggestContextWindow(
        request.systemPrompt.length + request.userMessage.length,
        numPredict,
      );

    const body: Record<string, unknown> = {
      model: this.model,
      stream: true,
      messages: [
        { role: "system", content: request.systemPrompt },
        { role: "user", content: request.userMessage },
      ],
      options: { num_ctx: numCtx, num_predict: numPredict },
      // The native field takes the schema itself. Absent for a plain
      // text completion, which is what leaving it off means.
      ...(request.responseSchema !== undefined ? { format: request.responseSchema } : {}),
    };

    const start = Date.now();
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw requestError(this.baseUrl, error);
    }

    if (!response.ok) {
      // The status rides on the error so the eval lane's retry
      // classifier can tell a model that is still loading from one that
      // does not exist -- it reads `status` off whatever is thrown.
      const detail = await response.text().catch(() => "");
      throw Object.assign(
        new Error(
          `Ollama request failed: ${response.status} ${response.statusText}`
            + (detail ? ` -- ${detail.slice(0, 500)}` : ""),
        ),
        { status: response.status },
      );
    }

    const chunk = await readChatStream(response);
    const latencyMs = Date.now() - start;

    return {
      // Native structured output returns bare JSON, but some models
      // still fence it. Kept from the previous implementation because
      // the failure it prevents has been seen in the wild.
      content: extractJson(chunk.content),
      // The tag the server answered under rather than the one this
      // client holds. They agree today; reading the server's answer is
      // what stops them diverging silently (barwise-917).
      modelUsed: chunk.model ?? this.model,
      ...(chunk.promptTokens !== undefined || chunk.completionTokens !== undefined
        ? {
          usage: {
            ...(chunk.promptTokens !== undefined ? { promptTokens: chunk.promptTokens } : {}),
            ...(chunk.completionTokens !== undefined
              ? { completionTokens: chunk.completionTokens }
              : {}),
          },
        }
        : {}),
      latencyMs,
      // Ollama's `done_reason` uses the same vocabulary as OpenAI's
      // `finish_reason` -- "stop" when it finished, "length" when it hit
      // num_predict or exhausted the context -- so the same mapping
      // applies. An empty reason stays absent rather than becoming
      // "not truncated".
      ...describeOpenAiStop(emptyToUndefined(chunk.doneReason)),
    };
  }
}

interface StreamedChat {
  readonly content: string;
  readonly doneReason?: string;
  /** The tag the server answered under; see OllamaChatChunk.model. */
  readonly model?: string;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
}

/**
 * Accumulate Ollama's newline-delimited JSON stream.
 *
 * Each line is a complete JSON object carrying one content fragment;
 * the final one has `done: true` and the counts. Lines can be split
 * across network chunks, so the tail is carried forward rather than
 * parsed -- assuming a chunk boundary falls on a newline works right up
 * until a long generation, which is exactly when it matters.
 */
async function readChatStream(response: Response): Promise<StreamedChat> {
  if (!response.body) throw new Error("Ollama returned no response body.");

  const decoder = new TextDecoder();
  let buffered = "";
  let content = "";
  let doneReason: string | undefined;
  let model: string | undefined;
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;

  const take = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    let chunk: OllamaChatChunk;
    try {
      chunk = JSON.parse(trimmed) as OllamaChatChunk;
    } catch {
      // A line that is not JSON is not recoverable context; skipping it
      // loses one fragment rather than the whole generation.
      return;
    }
    if (chunk.message?.content !== undefined) content += chunk.message.content;
    if (chunk.done_reason !== undefined) doneReason = chunk.done_reason;
    if (chunk.model !== undefined) model = chunk.model;
    if (chunk.prompt_eval_count !== undefined) promptTokens = chunk.prompt_eval_count;
    if (chunk.eval_count !== undefined) completionTokens = chunk.eval_count;
  };

  for await (const bytes of response.body as AsyncIterable<Uint8Array>) {
    buffered += decoder.decode(bytes, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) take(line);
  }
  take(buffered);

  return {
    content,
    ...(doneReason !== undefined ? { doneReason } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
  };
}

/**
 * Ollama writes `done_reason: ""` in some paths. An empty string is not
 * a reason, and passing it through would report a stop reason of "" --
 * worse than reporting none, because it looks like an answer.
 */
function emptyToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.length === 0 ? undefined : value;
}

/**
 * Extract JSON from a response that may be wrapped in markdown
 * code fences (```json ... ```). Returns the input unchanged if
 * no fences are found.
 */
export function extractJson(text: string): string {
  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  return fenceMatch ? fenceMatch[1]!.trim() : text;
}
