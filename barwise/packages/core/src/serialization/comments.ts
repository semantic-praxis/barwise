/**
 * The comments a YAML text holds, counted from the lexer's tokens, so a
 * `#` inside a quoted or block scalar is not one. `barwise migrate`
 * rewrites a file before 4.0 through the serializer, which keeps no
 * comment, and refuses to unless told to drop them (barwise-ok6): a
 * file's header comment can be the only place that says what depends on
 * it.
 */

import { Lexer } from "yaml";

/** How many `#` comments the text holds; 0 for none. */
export function countComments(text: string): number {
  let count = 0;
  for (const token of new Lexer().lex(text)) {
    if (token.startsWith("#")) count++;
  }
  return count;
}
