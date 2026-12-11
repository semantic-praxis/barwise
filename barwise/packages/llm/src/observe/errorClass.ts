/**
 * One reading of a provider's error message, shared by the call log
 * (`withCallLog`'s `errorKind`) and promptlab's retry policy
 * (`classifyFailure`).
 *
 * The two used to keep their own pattern lists. The call log's comment
 * said it mirrored the retry classifier "without importing it" because
 * promptlab depends on this package, but that dependency runs the right
 * way for the call log to own the classifier and for promptlab to call it.
 * The lists had already drifted: a mid-stream connection drop ("terminated",
 * "fetch failed") was a retryable network failure to the retry policy and
 * "other" in the log, so the log and the retry decision disagreed about
 * the same error (barwise-ur2).
 *
 * Message only. An HTTP status, where the SDK gives one, is retry policy
 * and stays in promptlab.
 */

/** What a provider error's message says it was. */
export type ErrorClass = "rate_limit" | "auth" | "network" | "other";

/**
 * Checked first. Providers routinely name the credential while rejecting a
 * request for throughput: "rate limit exceeded for your api key" is a rate
 * limit, not an auth failure, so generic auth wording must not capture it.
 */
const RATE_LIMIT_PATTERNS = [
  /\brate limit/i,
  /\brate.?limited\b/i,
  /\bquota exceeded\b/i,
  /\btoo many requests\b/i,
  /\boverloaded\b/i,
];

/**
 * Checked second, ahead of the network patterns, so "authentication timed
 * out" stays an auth failure.
 */
const AUTH_PATTERNS = [
  /could not resolve authentication/i,
  /\bapi key\b/i,
  /\bauthentication\b/i,
  /\bunauthorized\b/i,
  /\bpermission\b/i,
];

const NETWORK_PATTERNS = [
  /\btimeout\b/i,
  /\btimed out\b/i,
  /\bECONNRESET\b/,
  /\bECONNREFUSED\b/,
  /\bETIMEDOUT\b/,
  /\bENOTFOUND\b/,
  /\bEAI_AGAIN\b/,
  /\bsocket hang up\b/i,
  // undici's mid-stream connection drop is the bare message "terminated"
  // (and its cause, "other side closed"): no status, no code. Missing it
  // cost 6 of 15 calls on a 2026-08-28 dev arm, which died unretried on
  // ~2-minute streaming responses. The auth patterns still win first, so
  // "account terminated" wording from an auth failure stays auth.
  /\bterminated\b/i,
  /\bother side closed\b/i,
  /\bfetch failed\b/i,
];

/** Classify a provider error by its message: rate limit, then auth, then network. */
export function classifyErrorMessage(message: string): ErrorClass {
  if (RATE_LIMIT_PATTERNS.some((p) => p.test(message))) return "rate_limit";
  if (AUTH_PATTERNS.some((p) => p.test(message))) return "auth";
  if (NETWORK_PATTERNS.some((p) => p.test(message))) return "network";
  return "other";
}

/** `classifyErrorMessage` over any thrown value. */
export function classifyError(err: unknown): ErrorClass {
  return classifyErrorMessage(err instanceof Error ? err.message : String(err));
}
