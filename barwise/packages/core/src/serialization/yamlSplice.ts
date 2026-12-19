/**
 * Line-level splices into a user's YAML text, shared by the two writers
 * that edit a file in place rather than rewrite it: `storeIds` and
 * `writeDiagramLayout`. Both must leave a comment on the line they extend
 * with that line, which is why the offset rules live in one place.
 */

/**
 * Where and what to insert so `lines` follow the text ending at `offset`.
 * The lines go at the end of that text's line, so a comment on it stays
 * with it; when the text already ends its line there (a block scalar's
 * value ends after its newline), they go at `offset` itself. Each line
 * carries its own indentation.
 */
export function linesAfter(
  text: string,
  offset: number,
  lines: readonly string[],
  eol: string,
): { offset: number; text: string; } {
  if (offset > 0 && text[offset - 1] === "\n") {
    return { offset, text: lines.map((l) => `${l}${eol}`).join("") };
  }
  let lineEnd = text.indexOf("\n", offset);
  if (lineEnd === -1) lineEnd = text.length;
  else if (text[lineEnd - 1] === "\r") lineEnd -= 1;
  return { offset: lineEnd, text: lines.map((l) => `${eol}${l}`).join("") };
}

/**
 * `offset` moved back over the one line ending it follows, if any. A
 * block scalar's range ends after its newline; replacing a span that ends
 * there with text that does not would join the next line onto it.
 */
export function beforeLineEnd(text: string, offset: number): number {
  if (offset > 0 && text[offset - 1] === "\n") {
    return offset > 1 && text[offset - 2] === "\r" ? offset - 2 : offset - 1;
  }
  return offset;
}
