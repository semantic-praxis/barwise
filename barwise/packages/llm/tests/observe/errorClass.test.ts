import { describe, expect, it } from "vitest";
import { classifyError, classifyErrorMessage } from "../../src/observe/errorClass.js";

/**
 * Pins the one classifier that the call log and promptlab's retry policy
 * share (barwise-ur2). Before, each kept its own pattern list and they had
 * drifted; these cases are the union of what both lists matched.
 */
describe("classifyErrorMessage", () => {
  it.each([
    "429 Too Many Requests",
    "Rate limit exceeded",
    "You are being rate-limited",
    "quota exceeded for this project",
    "Overloaded",
  ])("reads %j as a rate limit", (message) => {
    expect(classifyErrorMessage(message)).toBe("rate_limit");
  });

  it.each([
    "Could not resolve authentication method. Expected either apiKey or authToken to be set.",
    "invalid api key",
    "authentication failed",
    "401 Unauthorized",
    "permission denied for model",
  ])("reads %j as an auth failure", (message) => {
    expect(classifyErrorMessage(message)).toBe("auth");
  });

  it.each([
    "Request timeout",
    "Request timed out",
    "connect ECONNRESET 1.2.3.4:443",
    "connect ECONNREFUSED 127.0.0.1:11434",
    "connect ETIMEDOUT",
    "getaddrinfo ENOTFOUND api.example.com",
    "getaddrinfo EAI_AGAIN api.example.com",
    "socket hang up",
    "terminated",
    "other side closed",
    "fetch failed",
  ])("reads %j as a network failure", (message) => {
    expect(classifyErrorMessage(message)).toBe("network");
  });

  it("reads a rate limit that names the credential as a rate limit", () => {
    expect(classifyErrorMessage("Rate limit exceeded for your api key")).toBe(
      "rate_limit",
    );
  });

  it("reads auth wording that mentions a timeout or termination as auth", () => {
    expect(classifyErrorMessage("authentication timed out")).toBe("auth");
    expect(classifyErrorMessage("api key terminated")).toBe("auth");
  });

  it("matches the system error codes by case", () => {
    // The codes are upper case from Node; a lower-case word is prose.
    expect(classifyErrorMessage("econnreset")).toBe("other");
  });

  it("reads anything else as other", () => {
    expect(classifyErrorMessage("something nobody has seen")).toBe("other");
    expect(classifyErrorMessage("")).toBe("other");
  });
});

describe("classifyError", () => {
  it("reads an Error by its message and anything else by String()", () => {
    expect(classifyError(new TypeError("terminated"))).toBe("network");
    expect(classifyError("429 Too Many Requests")).toBe("rate_limit");
    expect(classifyError(undefined)).toBe("other");
  });
});
