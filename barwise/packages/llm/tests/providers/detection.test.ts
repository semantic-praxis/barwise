/**
 * Tests for provider auto-detection's key list. factory.test.ts covers
 * detectProvider through createLlmClient; this pins the list itself,
 * which the Ollama provider's unreachable-server error also names
 * (barwise-ckt).
 */
import { afterEach, describe, expect, it } from "vitest";
import { detectProvider, KEYED_PROVIDERS } from "../../src/providers/detection.js";

const variables = KEYED_PROVIDERS.map((p) => p.variable);
const saved = Object.fromEntries(variables.map((v) => [v, process.env[v]]));

afterEach(() => {
  for (const [v, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[v];
    else process.env[v] = value;
  }
});

describe("KEYED_PROVIDERS", () => {
  it("falls back to ollama with none of its variables set", () => {
    for (const v of variables) delete process.env[v];
    expect(detectProvider()).toBe("ollama");
  });

  it.each(KEYED_PROVIDERS)(
    "picks $provider when $variable alone is set",
    ({ variable, provider }) => {
      for (const v of variables) delete process.env[v];
      process.env[variable] = "set";
      expect(detectProvider()).toBe(provider);
    },
  );

  it("tries the variables in list order", () => {
    for (const v of variables) process.env[v] = "set";
    expect(detectProvider()).toBe(KEYED_PROVIDERS[0]!.provider);
  });
});
