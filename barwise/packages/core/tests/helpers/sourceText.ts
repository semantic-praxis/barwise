/**
 * Source text with its comments removed, for the convention tests that scan
 * source for a call or a marker.
 *
 * A scan over the raw text is satisfied by a comment that names the thing
 * (barwise-1000): `lawPremises` passed on `fc.sample(` written in a doc
 * comment after the real call was renamed. A scan that avoided comments by
 * matching only a call (`name(`) went blind to a reference that is not a
 * call. Stripping comments first lets each scan match what it means.
 *
 * String and template literals are read first and kept, so the `/*` in
 * `"carries no structural/* diagnostic"` and the `//` in a URL start no
 * comment. It is not a lexer: a regular-expression literal holding `//` or
 * `/*` is read as a comment, and a template literal whose `${}` holds a
 * backtick ends early. The files these tests scan hold neither.
 */
const TOKENS =
  /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*$/gm;

export function withoutComments(source: string): string {
  return source.replace(TOKENS, (_match, literal: string | undefined) => literal ?? "");
}
