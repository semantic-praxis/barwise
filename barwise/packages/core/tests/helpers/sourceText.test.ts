import { describe, expect, it } from "vitest";
import { withoutComments } from "./sourceText.js";

describe("withoutComments", () => {
  it("removes line and block comments and keeps the code around them", () => {
    const source = [
      "/** names fc.sample( in prose */",
      "const a = 1; // and fc.sample( here",
      "/* fc.sample( */ const b = 2;",
    ].join("\n");
    expect(withoutComments(source)).toBe("\nconst a = 1; \n const b = 2;");
  });

  it("keeps string and template literals whole, comment markers included", () => {
    // The first is a test title in serialization.law.test.ts; read as the
    // start of a block comment, it hid every line down to the next `*/`.
    const source = [
      `it("carries no structural/* diagnostic", () => {});`,
      `const url = 'https://example.org'; const t = \`a // b\`;`,
      "const draw = fc.sample(x);",
    ].join("\n");
    expect(withoutComments(source)).toBe(source);
  });
});
