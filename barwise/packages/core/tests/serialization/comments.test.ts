import { describe, expect, it } from "vitest";
import { countComments } from "../../src/serialization/comments.js";

describe("countComments", () => {
  it("counts a header, a trailing and a flow comment", () => {
    const text = [
      "# header",
      'orm_version: "2.0" # trailing',
      "model:",
      "  # before a key",
      "  name: Shop",
      "  tags: [a, b] # after a flow list",
      "",
    ].join("\n");
    expect(countComments(text)).toBe(4);
  });

  it("does not count a # inside a quoted or block scalar", () => {
    const text = [
      "model:",
      '  name: "Shop # one"',
      "  other: 'b#c'",
      "  definition: |",
      "    # part of the text",
      "",
    ].join("\n");
    expect(countComments(text)).toBe(0);
  });
});
