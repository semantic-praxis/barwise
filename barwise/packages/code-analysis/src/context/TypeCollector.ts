/**
 * Type definition collector.
 *
 * Identifies enums, interfaces, type aliases, and class shapes from
 * source code. These often encode value constraints and entity
 * attributes directly.
 */

import type { TypeDefinitionContext, TypedProperty } from "../types.js";

/**
 * Regex patterns for type definitions.
 *
 * These patterns handle TypeScript, Java, and Kotlin syntax:
 * - TS: export enum Foo, export interface Foo, export class Foo, type Foo = ...
 * - Java: public enum Foo, public class Foo, public interface Foo
 * - Kotlin: enum class Foo, data class Foo, sealed class Foo, sealed interface Foo
 */
const ENUM_REGEX =
  /^\s*(?:export\s+|public\s+|private\s+|protected\s+|internal\s+)*enum\s+(?:class\s+)?(\w+)\s*(?:\([^)]*\)\s*)?\{([^}]*)\}/gm;
const INTERFACE_REGEX =
  /^\s*(?:export\s+|public\s+|private\s+|protected\s+|internal\s+|sealed\s+)*interface\s+(\w+)(?:\s+(?:extends|:)\s+[\w,\s<>]+)?\s*\{/gm;
const TYPE_ALIAS_REGEX = /^\s*(?:export\s+)?type\s+(\w+)\s*=\s*(.+?);/gm;
const CLASS_REGEX =
  /^\s*(?:export\s+|public\s+|private\s+|protected\s+|internal\s+|abstract\s+|final\s+|open\s+|data\s+|sealed\s+)*class\s+(\w+)(?:\s*(?:\(|extends|implements|:)[\w,\s<>()@]*?)?\s*\{/gm;

/**
 * Extract type definitions from TypeScript source code.
 *
 * This is a regex-based extraction that works without an LSP server.
 * It identifies the major type definition patterns in TypeScript:
 * enums, interfaces, type aliases, and classes.
 */
export function collectTypeDefinitions(
  sourceText: string,
  filePath: string,
): TypeDefinitionContext[] {
  const types: TypeDefinitionContext[] = [];

  // Enums
  let match;
  while ((match = ENUM_REGEX.exec(sourceText)) !== null) {
    const name = match[1]!;
    const body = match[2]!;
    const startLine = lineNumber(sourceText, match.index);
    const endLine = lineNumber(sourceText, match.index + match[0].length);

    const members = body
      .split(",")
      .map((m) => m.trim().split("=")[0]!.trim())
      .filter((m) => m.length > 0);

    types.push({
      name,
      kind: "enum",
      filePath,
      startLine,
      endLine,
      sourceText: match[0],
      members,
      referencedBy: [],
    });
  }
  ENUM_REGEX.lastIndex = 0;

  // Interfaces
  while ((match = INTERFACE_REGEX.exec(sourceText)) !== null) {
    const name = match[1]!;
    const startLine = lineNumber(sourceText, match.index);
    const body = extractBlock(sourceText, match.index + match[0].length - 1);
    const endLine = lineNumber(sourceText, match.index + match[0].length + body.length);
    const members = extractMembers(body);

    types.push({
      name,
      kind: "interface",
      filePath,
      startLine,
      endLine,
      sourceText: match[0] + body + "}",
      members,
      referencedBy: [],
    });
  }
  INTERFACE_REGEX.lastIndex = 0;

  // Type aliases (including union types)
  while ((match = TYPE_ALIAS_REGEX.exec(sourceText)) !== null) {
    const name = match[1]!;
    const value = match[2]!;
    const startLine = lineNumber(sourceText, match.index);
    const endLine = lineNumber(sourceText, match.index + match[0].length);

    // Extract union members if it's a string literal union
    const members = extractUnionMembers(value);

    types.push({
      name,
      kind: "type_alias",
      filePath,
      startLine,
      endLine,
      sourceText: match[0],
      members: members.length > 0 ? members : undefined,
      referencedBy: [],
    });
  }
  TYPE_ALIAS_REGEX.lastIndex = 0;

  // Classes
  while ((match = CLASS_REGEX.exec(sourceText)) !== null) {
    const name = match[1]!;
    const startLine = lineNumber(sourceText, match.index);
    const body = extractBlock(sourceText, match.index + match[0].length - 1);
    const endLine = lineNumber(sourceText, match.index + match[0].length + body.length);
    const members = extractMembers(body);

    types.push({
      name,
      kind: "class",
      filePath,
      startLine,
      endLine,
      sourceText: match[0] + body + "}",
      members,
      referencedBy: [],
    });
  }
  CLASS_REGEX.lastIndex = 0;

  return types;
}

/**
 * Extract type definitions from Kotlin source.
 *
 * Kotlin domain code declares a class's properties in its primary
 * constructor and often has no body at all: `data class Tenant(val
 * tenantId: String, val name: String)`. `CLASS_REGEX` requires a `{`
 * and cannot read a constructor's `name: Type` pairs, so on such a
 * project it found nothing and the importer returned an empty model with
 * exit 0 (barwise-dyq). Enums and type aliases still come from the shared
 * patterns; classes and interfaces come from `collectKotlinClasses`,
 * which reads the constructor, the supertype list and the body.
 */
export function collectKotlinTypeDefinitions(
  sourceText: string,
  filePath: string,
): TypeDefinitionContext[] {
  const shared = collectTypeDefinitions(sourceText, filePath)
    .filter((t) => t.kind !== "class" && t.kind !== "interface");
  return [...shared, ...collectKotlinClasses(sourceText, filePath)];
}

/**
 * A Kotlin class or interface header: annotations and modifiers on the
 * same line, then the keyword and the name. `enum class` is left to
 * `ENUM_REGEX` (`enum` is not in the modifier list, so it cannot match),
 * and `object` declarations are not types a model holds.
 */
const KOTLIN_DECL_REGEX =
  /^[ \t]*(?:@\w+(?:\([^)\n]*\))?\s+)*((?:(?:public|private|protected|internal|abstract|final|open|data|sealed|inner|value)\s+)*)(class|interface)\s+(\w+)/gm;

/** A constructor parameter that declares a property: `val name: Type = default`. */
const KOTLIN_PROPERTY_PARAM =
  /^(?:(?:override|private|protected|public|internal|open|final)\s+)*(?:val|var)\s+(\w+)\s*:\s*([^=]+?)\s*(?:=[\s\S]*)?$/;

function collectKotlinClasses(sourceText: string, filePath: string): TypeDefinitionContext[] {
  const types: TypeDefinitionContext[] = [];
  let match;
  while ((match = KOTLIN_DECL_REGEX.exec(sourceText)) !== null) {
    const name = match[3]!;
    const kind = match[2] === "interface" ? "interface" : "class";
    let p = match.index + match[0].length;

    p = skipBalanced(sourceText, skipSpace(sourceText, p), "<", ">");
    p = skipSpace(sourceText, p);
    const ctor = /^(?:(?:public|private|protected|internal)\s+)?(?:@\w+\s+)*constructor\s*/.exec(
      sourceText.slice(p),
    );
    if (ctor) p += ctor[0].length;

    const properties: TypedProperty[] = [];
    if (sourceText[p] === "(") {
      const end = skipBalanced(sourceText, p, "(", ")");
      for (const param of splitTopLevel(sourceText.slice(p + 1, end - 1))) {
        const bare = param.replace(/@\w+(?:\([^)]*\))?\s*/g, "").trim();
        const prop = KOTLIN_PROPERTY_PARAM.exec(bare);
        if (prop) properties.push({ name: prop[1]!, type: prop[2]!.trim() });
      }
      p = end;
    }

    const supertypes: string[] = [];
    p = skipSpace(sourceText, p);
    if (sourceText[p] === ":") {
      // The supertype list runs to the body or the end of the line; call
      // arguments (`User(userId)`) and type arguments are skipped whole.
      let q = p + 1;
      let depth = 0;
      while (q < sourceText.length) {
        const ch = sourceText[q]!;
        if (ch === "(" || ch === "<") depth++;
        else if (ch === ")" || (ch === ">" && sourceText[q - 1] !== "-")) depth--;
        else if (depth === 0 && (ch === "{" || ch === "\n")) break;
        q++;
      }
      for (const entry of splitTopLevel(sourceText.slice(p + 1, q))) {
        const head = /^\s*([\w.]+)/.exec(entry)?.[1];
        if (head && head !== "where") supertypes.push(head.split(".").pop()!);
      }
      p = q;
    }

    let body = "";
    const bodyStart = skipSpace(sourceText, p);
    if (sourceText[bodyStart] === "{") {
      body = extractBlock(sourceText, bodyStart);
      p = bodyStart + body.length + 2;
    }

    const members = [...new Set([...properties.map((pr) => pr.name), ...extractMembers(body)])];
    types.push({
      name,
      kind,
      filePath,
      startLine: lineNumber(sourceText, match.index),
      endLine: lineNumber(sourceText, Math.max(match.index, p - 1)),
      sourceText: sourceText.slice(match.index, p).trimEnd(),
      members,
      ...(properties.length > 0 ? { properties } : {}),
      ...(supertypes.length > 0 ? { supertypes } : {}),
      referencedBy: [],
    });
  }
  KOTLIN_DECL_REGEX.lastIndex = 0;
  return types;
}

/** Skip spaces, tabs and newlines from `i`. */
function skipSpace(source: string, i: number): number {
  while (i < source.length && /\s/.test(source[i]!)) i++;
  return i;
}

/**
 * If `source[i]` opens a bracket, return the index just past its match;
 * otherwise return `i` unchanged. Brackets inside string literals are
 * not special-cased: a default value like `"(x"` can end a constructor
 * early, which loses that class's later properties rather than failing.
 */
function skipBalanced(source: string, i: number, open: string, close: string): number {
  if (source[i] !== open) return i;
  let depth = 0;
  for (let j = i; j < source.length; j++) {
    if (source[j] === open) depth++;
    else if (source[j] === close && --depth === 0) return j + 1;
  }
  return source.length;
}

/** Split on commas outside any `()`, `<>`, `[]` or `{}`; the `>` of a `->` closes nothing. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if ("(<[{".includes(ch)) depth++;
    else if (")]}".includes(ch) || (ch === ">" && text[i - 1] !== "-")) depth--;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * Get 1-based line number for a character offset in source text.
 */
function lineNumber(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}

/**
 * Extract the body of a block (between { and matching }).
 */
function extractBlock(source: string, openBrace: number): string {
  let depth = 1;
  let i = openBrace + 1;
  while (i < source.length && depth > 0) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") depth--;
    if (depth > 0) i++;
  }
  return source.substring(openBrace + 1, i);
}

/**
 * Extract member names from a block body (interface/class).
 *
 * Handles:
 * - TypeScript: name: type, readonly name: type, name?: type
 * - Java: private String name;  or  Type name;
 * - Kotlin: val name: Type, var name: Type
 */
function extractMembers(body: string): string[] {
  const members: string[] = [];
  const seen = new Set<string>();

  // TypeScript/Kotlin style: name: type or name?: type or val/var name: type
  const tsRegex = /^\s*(?:readonly\s+|val\s+|var\s+)?(\w+)\s*[?:]/gm;
  let match;
  while ((match = tsRegex.exec(body)) !== null) {
    const name = match[1]!;
    if (!seen.has(name)) {
      seen.add(name);
      members.push(name);
    }
  }

  // Java style: access_modifier? Type name;
  const javaRegex =
    /^\s*(?:private|protected|public|final|static|transient|volatile)\s+(?:\w+(?:<[^>]*>)?)\s+(\w+)\s*[;=]/gm;
  while ((match = javaRegex.exec(body)) !== null) {
    const name = match[1]!;
    if (!seen.has(name)) {
      seen.add(name);
      members.push(name);
    }
  }

  return members;
}

/**
 * Extract members from a union type (string literal union).
 */
function extractUnionMembers(value: string): string[] {
  // Match: "a" | "b" | "c" or 'a' | 'b' | 'c'
  const literals = value.match(/['"]([^'"]+)['"]/g);
  if (!literals) return [];
  return literals.map((l) => l.replace(/['"]/g, ""));
}
