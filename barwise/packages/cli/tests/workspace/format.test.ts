/**
 * Direct unit tests for the output-formatting helpers. Every other test
 * in this package exercises them indirectly through a command; these
 * pin the empty-input and less-common category branches directly.
 */
import type { Diagnostic } from "@barwise/core";
import type { Counterexample } from "@barwise/core/counterexample";
import { describe, expect, it } from "vitest";
import { formatCounterexamples, formatDiagnostics } from "../../src/workspace/format.js";

describe("formatDiagnostics", () => {
  it("returns an empty string for no diagnostics", () => {
    expect(formatDiagnostics([])).toBe("");
  });

  it("renders one line per diagnostic", () => {
    const diagnostics: Diagnostic[] = [
      { severity: "error", message: "bad", elementId: "e1", ruleId: "r1" },
    ];
    expect(formatDiagnostics(diagnostics)).toContain("ERROR");
    expect(formatDiagnostics(diagnostics)).toContain("bad");
  });
});

describe("formatCounterexamples", () => {
  it("returns an empty string for no counterexamples", () => {
    expect(formatCounterexamples([])).toBe("");
  });

  it("renders a header and one line per counterexample", () => {
    const counterexamples: Counterexample[] = [
      {
        factTypeIds: ["ft1"],
        constraintType: "mandatory",
        forbidden: [],
        segments: [],
        text: "Some customer has no name.",
      },
    ];
    const out = formatCounterexamples(counterexamples);
    expect(out).toContain("Counterexamples (what the constraints rule out):");
    expect(out).toContain("Some customer has no name.");
  });
});
