/**
 * Which provider a call gets when none is named.
 *
 * Its own module so the Ollama provider can name the variables in its
 * error without importing the factory, which imports it (barwise-ckt).
 * The error and `detectProvider` read the same list, so a provider added
 * here is named there too.
 */

import type { ProviderName } from "./factory.js";

/** The keyed providers, in the order auto-detection tries their variables. */
export const KEYED_PROVIDERS: readonly {
  readonly variable: string;
  readonly provider: ProviderName;
}[] = [
  { variable: "ANTHROPIC_API_KEY", provider: "anthropic" },
  { variable: "OPENAI_API_KEY", provider: "openai" },
];

/**
 * Detect the LLM provider from environment variables.
 *
 * The first keyed provider whose variable is set, and ollama, which needs
 * no key, when none is.
 */
export function detectProvider(): ProviderName {
  for (const { variable, provider } of KEYED_PROVIDERS) {
    if (process.env[variable]) return provider;
  }
  return "ollama";
}
