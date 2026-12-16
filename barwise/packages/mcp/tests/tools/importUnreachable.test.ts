/**
 * MCP's `import_transcript` with an Ollama that is not running
 * (barwise-ckt). The issue asks for the same text on the CLI and MCP;
 * both pass the provider's error through, so this checks that MCP's
 * path does not rewrap it. The tool takes no base URL, so the client is
 * passed in, pointed at a port that was just free.
 */
import { OllamaLlmClient } from "@barwise/llm";
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { executeImport } from "../../src/tools/import.js";

describe("import_transcript when Ollama cannot be reached", () => {
  it("fails with the provider's own explanation", async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number; };
    await new Promise<void>((done) => server.close(() => done()));
    const baseUrl = `http://127.0.0.1:${port}`;

    await expect(
      executeImport(
        "Customers place orders.",
        "Model",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        new OllamaLlmClient({ baseUrl }),
      ),
    ).rejects.toThrow(
      `Could not reach Ollama at ${baseUrl} (fetch failed: ECONNREFUSED). `
        + "Start Ollama at that address. To use another provider, set ANTHROPIC_API_KEY "
        + "or OPENAI_API_KEY",
    );
  });
});
