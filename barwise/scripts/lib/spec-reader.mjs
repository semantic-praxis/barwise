/**
 * What a spec says about itself: its header fields and the repository
 * paths it plans to change (docs/specs/plan-scope-check.spec.md, WS2).
 *
 * One reader for every script that asks. `audit-spec-status` decides
 * which paths a spec names, and the scope report and the plan-review
 * check ask the same question; a second parser would be the must-agree
 * copy root CLAUDE.md forbids. Pure: the caller supplies `exists`, so the
 * same reader serves the working tree and a historical `--at` tree.
 */
import { matchesPattern } from "./review-tiers.mjs";

/**
 * The specs the audit and check:spec-touches read: tracked specs,
 * archived ones excepted. An archived spec is a frozen record, and a gate
 * failing on its header would ask someone to rewrite history.
 */
export function inSpecCorpus(f) {
  return f.startsWith("barwise/docs/specs/") && f.endsWith(".spec.md") && !f.includes("/archive/");
}

/**
 * The tracked paths a `Touches:` entry stands for: itself, or for a
 * pattern (review-tiers' language: `*` is one whole segment, `x/` a
 * directory), every tracked path it matches.
 */
export function entryPaths(path, files) {
  // A directory stands for the files under it, so the audit's filters
  // (wiring, code, barrels) apply to each, as they do to inferred paths.
  if (path.includes("*") || path.endsWith("/")) return files.filter((f) => matchesPattern(f, path));
  return [path];
}

/** Extensions the audit treats as code. Markdown and the like are not. */
export const CODE = /\.(ts|tsx|mjs|cjs|js|json|ya?ml|py|sh)$/;

/**
 * A package barrel is touched by every change to its package, so a spec
 * naming one fires on work that has nothing to do with it. Measured:
 * `core/src/index.ts` alone accounted for every false signal in the
 * audit's prototype sweep. Excluding barrels is what keeps it a signal.
 */
export const HUB = /(^|\/)(index|registration)\.ts$/;

/**
 * Shared wiring: planned by many specs, owned by none. A `Touches:` entry
 * under one of these is a planned change for the scope report and plan
 * review, and is ignored by the audit -- otherwise every commit touching
 * ci.yml would make every Draft spec that lists it look stale.
 */
export const WIRING = [
  ".github/workflows/",
  "package.json",
  "barwise/package.json",
  "CLAUDE.md",
  "barwise/scripts/tests/",
  "barwise/docs/specs/",
  ".beads/",
];

export function isWiring(path) {
  return WIRING.some((w) => (w.endsWith("/") ? path.startsWith(w) : path === w));
}

/**
 * The shape of Status that claims nothing exists yet. Shared by
 * audit:specs and check:plan-review, which ask the same question of a
 * Status: one at HEAD, the other at a pull request's merge base.
 *
 * Two alternatives, because the same claim appears in two positions. The
 * anchored one is the common case (`Draft ...`, `Proposed ...`). The
 * unanchored phrase catches it mid-line: `conformance-property.spec.md`
 * reads "Accepted (all decisions resolved 2026-08-25; both workstreams
 * open -- design only, no implementation in this PR)", which asserts
 * exactly what an anchored `Draft` does and escaped the audit purely on
 * where its author put it.
 *
 * This is NOT the widening to partial specs that barwise-912 warns
 * against. That would mean inferring from "workstreams 1 and 2
 * implemented" which ones actually shipped, which no header can settle.
 * This is the identical claim -- nothing was built -- matched wherever
 * it sits. "No workstream implemented" is the same claim in the words
 * two specs used on 2026-09-06, and both sat outside the audit for a
 * whole workstream of commits until the first PR to land one noticed
 * (#426, session review); the audit's test plants that exact phrasing.
 *
 * "Not implemented" (and "not yet implemented") is the same claim, and
 * the plainest spelling of it; edge-release-currency.spec.md shipped
 * with it beside an implemented workstream and the gate stayed green
 * (barwise-1048). It is matched only at the start: after what shipped,
 * "WS0 complete; WS1-WS8 not implemented" is the partial claim
 * barwise-912 keeps out.
 *
 * Widening this regex is not full coverage. audit:specs compares a spec
 * with the commits AFTER the one that last touched it, so a Status that
 * says nothing is built, committed together with the code that builds
 * it, is never seen. Only a reviewer reading the spec catches that one.
 */
export const CLAIMS_NOTHING_BUILT =
  /^\s*(draft|proposed|design only|not (yet )?implemented)\b|\bno (implementation|workstreams? implemented)\b/i;

/**
 * The header block: the lines after the title and before the first `##`
 * heading. Fields are read only here, so an example of a field inside a
 * code block in the body is never taken as the spec's own.
 */
export function headerBlock(text) {
  const { lines, start, end } = headerBounds(text);
  return lines.slice(start, end).join("\n");
}

/**
 * Everything but the header block: the title and the body. The plan a
 * `Plan-reviewed:` line vouches for is this text, so adding that line (or
 * updating Status) after the review leaves it unchanged, while any edit
 * to the plan itself does not (plan-scope-check.spec.md, WS6).
 */
export function specBody(text) {
  const { lines, start, end } = headerBounds(text);
  return [...lines.slice(0, start), ...lines.slice(end)].join("\n");
}

/** One boundary for the header block, so the two readers above split alike. */
function headerBounds(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("# ")) + 1;
  const end = lines.findIndex((l, i) => i >= start && l.startsWith("## "));
  return { lines, start, end: end === -1 ? lines.length : end };
}

/**
 * A header value, which may run over several lines. `Tracking:` usually
 * does -- it mixes issue ids, sibling specs and review documents across a
 * paragraph -- and reading only its first line silently loses the ids on
 * the rest. That is not hypothetical: it dropped `norma-export`'s three
 * issues and one of `mandatory-existence-witness`'s two, which moved both
 * specs into the wrong survey class. A value ends at the next header
 * field or the first blank line, and is read from the header block only.
 */
/**
 * The start of a header field line, as `header()` ends a value at it:
 * a capitalised name, a colon, then a space or tab. Exported so a reader
 * that lists a header's fields agrees with `header()` about where one
 * field ends (adr-enforcement.mjs).
 */
export const FIELD_LINE = "[A-Z][A-Za-z-]*:[ \\t]";

export function header(text, field) {
  const m = new RegExp(
    // `$` is NOT the terminator: under the `m` flag it matches at every
    // line end, so the lookahead fires immediately and the value is
    // truncated to its first line. `(?![\\s\\S])` is end of input.
    `^${field}:[ \\t]*([\\s\\S]*?)(?=\\n${FIELD_LINE}|\\n[ \\t]*\\n|(?![\\s\\S]))`,
    "m",
  ).exec(headerBlock(text));
  return m ? m[1].trim() : undefined;
}

/**
 * The spec's `Touches:` entries, or undefined when it has none. Each is
 * `{ path, mark }`: `+` a file the plan creates (may be absent), `-` one
 * it deletes (may be gone), `""` one that must be tracked.
 */
export function touches(text) {
  const value = header(text, "Touches");
  if (value === undefined) return undefined;
  // Commas or line ends: a wrapped header whose author dropped the comma
  // is still two entries, not one path with a newline in it.
  return value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const mark = s[0] === "+" || s[0] === "-" ? s[0] : "";
    // Trimmed after the mark, so `+ path` is `path`, not " path", which
    // would skip the gate (marked) and match nothing in the audit.
    return { path: (mark ? s.slice(1) : s).trim(), mark };
  });
}

/**
 * The commit the new-spec rule is judged against
 * (docs/specs/touches-required.spec.md): a corpus spec whose file name
 * appears nowhere under barwise/docs/specs/ in this commit's tree is new,
 * and must declare a `Touches:` entry naming a tracked path. It is the
 * merge base of the branch that landed the rule, so it is a commit main
 * already held before that branch existed: it stays reachable however
 * the branch merges, and every full clone has it.
 *
 * Fixed rather than a per-change base, because a moving base exempts
 * whatever it has already absorbed: a spec pushed straight to main, or
 * whose push run `cancel-in-progress` cancelled, was existing for the
 * next push's before-SHA and so exempt forever. Against a fixed commit,
 * a spec that lands by any route is checked on every later run.
 */
export const TOUCHES_REQUIRED_SINCE = "014a46028ea4561c84af0e40263c6154e69af944";

/** The specs directory, which a new spec's own entries may not lean on. */
export const SPECS_DIR = "barwise/docs/specs/";

/**
 * The paths a new spec's entry stands for, for the new-spec rule. An
 * unmarked entry expands against `current` (the tree it is read in), as
 * the audit expands it: a pattern or `x/` to what it matches, a plain path
 * to itself, which the tree rule holds to a tracked file. A `-` entry
 * names a path that may already be gone, so it expands against `known`,
 * every path tracked at the cutoff, in the current tree, or at any commit
 * between: the path itself, or the files under it when it is a directory,
 * spelled with or without the trailing slash. A `-` pattern and a `+`
 * entry stand for nothing here.
 */
export function newSpecEntryPaths(e, current, known) {
  if (e.path === "" || e.mark === "+") return [];
  if (e.mark === "") return entryPaths(e.path, current);
  // Compared literally, so a `-` pattern names no path and counts for
  // nothing, with no branch of its own.
  const p = e.path.replace(/\/+$/, "");
  return known.filter((f) => f === p || f.startsWith(`${p}/`));
}

/**
 * What the new-spec rule makes of a spec's `Touches:` entries
 * (docs/specs/touches-required.spec.md): "none" (no field), "empty" (a
 * field with no entries, which check:spec-touches already reports),
 * "marked-only" (no entry that counts), or "satisfies". An entry counts
 * when it stands for (`newSpecEntryPaths`) at least one path outside
 * barwise/docs/specs/. `+` entries never do, or `Touches: +none` would
 * pass. Paths under barwise/docs/specs/ never do: the spec's own path, or
 * the directory, is tracked as soon as the spec is, so it would satisfy
 * the rule by naming the plan instead of what the plan changes -- the file
 * check:plan-review drops from a plan's implementation for the same
 * reason. Expanded, not compared as text, so `barwise/docs/`, a pattern
 * matching only the spec, or `-barwise/docs/specs` without its slash
 * cannot slip through. Shared by the gate and measure-touches-required,
 * whose counts are the gate's acceptance test.
 */
export function newSpecVerdict(entries, current, known) {
  if (entries === undefined) return "none";
  if (entries.length === 0) return "empty";
  const real = entries.some((e) =>
    // With a slash appended, so the directory's own bare name is inside it.
    newSpecEntryPaths(e, current, known).some((p) => !`${p}/`.startsWith(SPECS_DIR))
  );
  return real ? "satisfies" : "marked-only";
}

/**
 * The specs a branch names: each in `corpus` that the branch changes, or
 * whose file name a commit message on it mentions. One rule for the scope
 * report (plan-scope) and the plan-review gate, which the spec says use
 * the same one; a name matches a spec at any depth of the corpus.
 */
export function namedSpecs(changed, corpus, messages) {
  const mentioned = new Set([...messages.matchAll(/[A-Za-z0-9_.-]+\.spec\.md/g)].map((m) => m[0]));
  const changes = new Set(changed);
  return corpus.filter((s) => changes.has(s) || mentioned.has(s.slice(s.lastIndexOf("/") + 1)));
}

/**
 * Repo paths a spec names in backticks. Specs write them relative to
 * `barwise/`, to `barwise/packages/`, or from the repo root, so each
 * candidate is tried against all three and kept only if `exists` knows
 * it. The defaults are the audit's; the options widen it for the scope
 * report, which also counts directories, non-code files, bare root
 * names and barrels as planned.
 */
export function namedPaths(text, exists, opts = {}) {
  const { dirs = false, anyExtension = false, bare = false, barrels = false } = opts;
  const out = new Set();
  // A slash anywhere, so a single-segment directory (`optimizer/`) is a
  // token too; the filters below still decide what counts.
  const token = bare ? /`([^`\s]+)`/g : /`([^`\s]*\/[^`\s]*)`/g;
  for (const m of text.matchAll(token)) {
    const raw = m[1].replace(/[.,;:)]+$/, "");
    const isDir = raw.endsWith("/");
    if (isDir) {
      if (!dirs) continue;
    } else if (!(anyExtension ? /\.[A-Za-z0-9]+$/ : CODE).test(raw)) {
      continue;
    }
    if (!barrels && HUB.test(raw)) continue;
    const clean = raw.replace(/\/$/, "");
    for (const cand of [clean, `barwise/${clean}`, `barwise/packages/${clean}`]) {
      if (exists(cand)) {
        out.add(isDir ? `${cand}/` : cand);
        break;
      }
    }
  }
  return [...out];
}

/**
 * The commit the open-decisions rule is judged against
 * (plan-before-code#open-decisions-reviewer, adr-batch10-enforcers.spec.md
 * WS2): a corpus spec whose file name is absent from barwise/docs/specs/ in
 * this commit's tree is new, and must carry an `## Open decisions` section
 * the form below accepts. The tip of `main` when the rule was drafted
 * (#1000's merge), fixed for the reason `TOUCHES_REQUIRED_SINCE` is: a
 * moving base exempts whatever it has already absorbed. Specs older than
 * this are exempt (the owner's decision), not conforming: 75 of 201 lacked
 * the heading, and sweeping them is barwise-1007's.
 */
export const OPEN_DECISIONS_REQUIRED_SINCE = "d522e899b585ae19bc7159f74fa1d7b47f6f8226";

/**
 * What an entry of an Open decisions section must say somewhere: that it
 * was settled ("resolved", "decided", "taken as") or what the default is
 * ("recommend", "default"). A shadow of "gives a recommended default", not
 * the property: the gate holds that the cue is present, and a reviewer
 * holds that it is true.
 */
// Whole words only, and never inside a code span (code review: "undecided",
// "unresolved" and `default` all passed as a substring match).
export const DECISION_CUE = /\b(?:recommend(?:s|ed|ation)?|resolved|taken as|decided|default)\b/i;
const withoutCodeSpans = (text) => text.replace(/`[^`\n]*`/g, "");

/**
 * A spec's Open decisions section, read outside code fences: `undefined`
 * when there is no `## Open decisions` heading (a suffix such as
 * "(for review)" is part of the heading, not a different one), otherwise
 * `{ entries, prose }`. An entry is a top-level list item (`- ` or `N. `
 * at column 0) with the lines up to the next such item, so a nested bullet
 * or a second paragraph is part of the entry it follows. `prose` is the
 * section's text outside any entry, which is how "None." is told from a
 * section that only introduces nothing.
 */
export function openDecisions(text) {
  const lines = text.split("\n");
  let fenced = false;
  let inSection = false;
  let found = false;
  const entries = [];
  const prose = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      if (inSection) {
        if (entries.length) entries[entries.length - 1] += `\n${line}`;
        else prose.push(line);
      }
      continue;
    }
    if (!fenced && line.startsWith("## ")) {
      if (inSection) break;
      if (/^## Open decisions(\s|$)/i.test(line)) {
        inSection = true;
        found = true;
      }
      continue;
    }
    if (!inSection) continue;
    // A top-level item with any marker, and a ### question, is an entry of
    // its own (code review: a `*` bullet or a ### block folded into the item
    // above). A nested bullet stays with its parent: options and the
    // recommendation are written as sub-bullets under one question.
    if (!fenced && /^([-*+] |\d+\. |#{3,} )/.test(line)) entries.push(line);
    else if (entries.length) entries[entries.length - 1] += `\n${line}`;
    else prose.push(line);
  }
  return found ? { entries, prose: prose.join("\n").trim() } : undefined;
}

/**
 * The findings on one spec under the open-decisions rule, as strings;
 * empty when it conforms. "None." alone is accepted: the template tells an
 * author to drop sections that do not apply, so refusing an empty one
 * would contradict it. Anything else without an entry is a finding, since
 * a section of prose is where a decision gets made silently.
 */
export function openDecisionsFindings(text) {
  const section = openDecisions(text);
  if (section === undefined) return ["has no `## Open decisions` heading"];
  const { entries, prose } = section;
  if (entries.length === 0) {
    return /^None\.?$/i.test(prose) ? [] : [
      prose === ""
        ? "`## Open decisions` has no entry (write the entries, or say only `None.`)"
        : "`## Open decisions` has no list entry and does not say only `None.`",
    ];
  }
  return entries.filter((e) => !DECISION_CUE.test(withoutCodeSpans(e))).map((e) =>
    `an Open decisions entry names no recommendation or resolution (needs one of: recommend, resolved, taken as, decided, default): ${
      e.split("\n")[0].slice(0, 80)
    }`
  );
}
