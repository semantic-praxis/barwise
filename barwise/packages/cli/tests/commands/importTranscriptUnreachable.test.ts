/**
 * `import transcript` with an Ollama that is not running (barwise-ckt).
 *
 * Unmocked, unlike importTranscript.test.ts: the point is the text a
 * real refused connection produces, which used to be a bare "fetch
 * failed". The port is one that was just free, so nothing answers it.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCli } from "../workspace/run.js";

let dir: string;
let baseUrl: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "barwise-unreachable-"));
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number; };
  await new Promise<void>((done) => server.close(() => done()));
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("barwise import transcript when Ollama cannot be reached", () => {
  it("names the URL it tried and the variables that pick another provider", async () => {
    const transcript = join(dir, "t.md");
    writeFileSync(transcript, "Customers place orders.");

    const result = await runCli([
      "import",
      "transcript",
      transcript,
      "--provider",
      "ollama",
      "--base-url",
      baseUrl,
    ]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      `Error: Could not reach Ollama at ${baseUrl} (fetch failed: ECONNREFUSED).`,
    );
    expect(result.stderr).toContain("set ANTHROPIC_API_KEY or OPENAI_API_KEY");
    expect(result.stderr).not.toMatch(/^Error: fetch failed$/m);
  });
});
