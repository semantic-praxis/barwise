#!/usr/bin/env node
/**
 * A spec's plan is reviewed before its implementation is committed
 * (docs/specs/plan-scope-check.spec.md, WS6).
 *
 * The owner's rule: `/code-review` and `/pr-review` run on the spec
 * before any implementation commit, and the spec records it in its
 * header as `Plan-reviewed: <commit> (code-review, pr-review)`. Measured
 * before this existed: 90 of 120 spec-adding PRs since 2026-07-01
 * shipped code in the same PR, so the spec was reviewed, if at all,
 * beside the code it was meant to shape.
 *
 * WHICH SPECS. A spec is covered when the PR names it -- its file is in
 * the diff, or its file name is in a commit message on the branch -- and
 * the diff changes a path in its `Touches:` (read at the merge base and at
 * HEAD, so dropping an entry or archiving the spec does not take it out),
 * and it is new in the diff or its Status at the merge base claims nothing
 * is built (a missing Status counts as claiming nothing). Only specs the
 * PR names: covering every spec whose `Touches:` lists a changed file
 * made unrelated PRs that edit `ci.yml` or a skill answer for some Draft
 * spec's review, six findings in three rounds on PR #714 (Open decision
 * 5). Status is read at the base, not the head, because a compliant
 * first workstream updates Status in the commit that lands it.
 *
 * WHAT IT REQUIRES. A `Plan-reviewed:` line, at HEAD, naming a commit R
 * that (1) is a proper ancestor of every commit on the branch that changes
 * one of those `Touches:` paths -- on a merged side line too, not only
 * the first in topological order -- (2) contains the spec, and (3) carries
 * the same spec body -- everything but the header block -- as the parent
 * of each commit where a line of implementation began (F, the first such
 * commit, and the start of any side line merged in): the plan as
 * implementation began. A review of an earlier draft does not
 * vouch for a plan rewritten after it; adding the line itself, or a
 * Status update, leaves the body alone. The spec says "the body at that
 * first change"; read literally, that includes F's own edits, so a spec
 * amended in its first implementation commit failed while the same
 * amendment one commit later passed (#721, measured). The parent is the
 * reading under which the two agree.
 *
 * Two further holds (plan-before-code, decision 2; barwise-wzl). The line
 * must already be in the spec at the parent of each commit where
 * implementation began: a line added alongside or after the code can name
 * an earlier commit and still have been written after the fact. A
 * re-point of a standing line (after a rebase, say) keeps it there, so it
 * is judged only by rule (1) above. And the value after the commit must
 * contain both words `code-review` and `pr-review`, in any order with
 * anything else around them: eight specs annotate it (`; re-pointed ...`,
 * `x5`), so an exact match rejects real ones. This is a form check; it does not show the
 * reviews ran.
 *
 * WHAT IT CANNOT PROVE: that the reviews ran well. It ties the claim to a
 * named commit and a body a later reader can compare.
 *
 * Base: `--base <ref>`, else $BASE_SHA (ci.yml passes the pull request's
 * base commit), else origin/main. The changed files are the three-dot
 * diff `base...HEAD`, as pr-risk reads them: a two-dot diff counts the
 * base's own new commits as this branch's changes. `--head <rev>` stands
 * in for HEAD, to measure the rule over merged history; nothing in CI
 * passes it. Committed state only, read through git, so a pre-push run
 * checks what is being pushed.
 *
 * Exit 0 every covered spec was reviewed first (or none is covered), 1 a
 * covered spec was not (named), 2 git or a spec could not be read, or the
 * clone is shallow -- ancestry in a truncated history is not an answer.
 */
import { opt } from "./lib/args.mjs";
import { gitAt } from "./lib/git-run.mjs";
import { parseNameStatus } from "./lib/name-status.mjs";
import {
  CLAIMS_NOTHING_BUILT,
  entryPaths,
  header,
  inSpecCorpus,
  namedSpecs,
  specBody,
  touches,
} from "./lib/spec-reader.mjs";
import { REPO_ROOT } from "./lib/tracked.mjs";

function refuse(message) {
  console.error(`check:plan-review: cannot answer -- ${message}`);
  console.error("Refusing rather than reporting that every plan was reviewed.");
  process.exit(2);
}

/**
 * A reading from lib/git-run.mjs, or a refusal naming the command. The
 * readings are shared with check:spec-touches, so the two gates read git's
 * failures alike: `answers` throws on 128 rather than reading it as "no",
 * which would blame the author for what git could not see.
 */
const g = gitAt(REPO_ROOT);
const refusing = (read) => (arg) => {
  try {
    return read(arg);
  } catch (err) {
    return refuse(err.message);
  }
};
/** git at the repository root, or a refusal naming the command. */
const git = refusing(g.run);
/** Whether git says yes (exit 0) or no (exit 1); anything else refuses. */
const gitAnswers = refusing(g.answers);
/** The full id of the commit `sha` abbreviates, or undefined when there is none. */
const resolveCommit = refusing(g.commit);

/**
 * Whether `rev` holds `path`, from a listing rather than an exit status:
 * `cat-file -e` exits 128 both for an absent path and for a git that
 * failed, and only the listing tells them apart.
 */
const holds = (rev, path) => git(["ls-tree", "-z", "--name-only", rev, "--", path]) !== "";

let base, head;
try {
  base = opt("--base") ?? (process.env.BASE_SHA?.trim() || "origin/main");
  head = opt("--head") ?? "HEAD";
} catch (err) {
  refuse(err.message);
}

if (git(["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
  refuse(
    "this is a shallow clone, so whether a review commit precedes the first\n"
      + "  implementation commit cannot be read. Fix: git fetch --unshallow",
  );
}

const mergeBase = git(["merge-base", base, head]).trim();
if (!mergeBase) refuse(`no merge base between ${base} and ${head}.`);

// -z prints names exactly; --no-renames keeps a rename's source path,
// which is as much a change to a planned file as its destination.
let changed;
try {
  changed = parseNameStatus(
    git(["diff", "--name-status", "-z", "--no-renames", `${base}...${head}`]),
  ).map((r) => r.path);
} catch (err) {
  refuse(err.message);
}

// The specs the branch names (the rule plan-scope shares), from the corpus
// at HEAD and at the merge base: a spec the branch archives or deletes is
// still one whose plan it may be implementing.
const corpusAt = (rev) =>
  git(["ls-tree", "-r", "--name-only", "-z", rev, "--", "barwise/docs/specs/"])
    .split("\u0000").filter(inSpecCorpus);
const corpus = [...new Set([...corpusAt(head), ...corpusAt(mergeBase)])].sort();
const messages = git(["log", "--format=%B", `${mergeBase}..${head}`]);
const named = namedSpecs(changed, corpus, messages);

const read = (rev, path) => git(["show", `${rev}:${path}`]);

/** Each path's object at a commit, by path; an absent path has none. */
const objectsAt = (rev, paths) =>
  new Map(
    git(["ls-tree", "-r", "-z", rev, "--", ...paths]).split("\u0000").filter(Boolean).map((
      entry,
    ) => {
      const tab = entry.indexOf("\t");
      return [entry.slice(tab + 1), entry.slice(0, tab).split(" ")[2]];
    }),
  );

/**
 * Whether commit c is a merge that changes none of the paths: each holds
 * there what some parent already held. A conflict resolution, or any other
 * new content in a merge, is a change and stays.
 */
function passesThrough(c, paths) {
  const parents = git(["rev-list", "--parents", "-n", "1", c]).trim().split(" ").slice(1);
  if (parents.length < 2) return false;
  const own = objectsAt(c, paths);
  const theirs = parents.map((p) => objectsAt(p, paths));
  return paths.every((p) => theirs.some((t) => t.get(p) === own.get(p)));
}
const short = (sha) => sha.slice(0, 8);

const failures = [];
const checked = [];
for (const spec of named) {
  const atBase = holds(mergeBase, spec) ? read(mergeBase, spec) : undefined;
  // The spec as the branch leaves it, or as it stood when the branch
  // removes it; the review line is read from this.
  const text = holds(head, spec) ? read(head, spec) : atBase;
  // Both sides' entries: a branch that drops an implemented path from
  // Touches: (a header edit, which leaves a review standing) is still
  // implementing it.
  const entries = [...(touches(text) ?? []), ...(atBase ? touches(atBase) ?? [] : [])];
  // No declaration, no plan to hold the diff against. check:spec-touches
  // owns an empty one.
  if (entries.length === 0) continue;

  if (atBase !== undefined) {
    // A missing Status is read as claiming nothing, as a new spec's is.
    const status = header(atBase, "Status");
    if (status !== undefined && !CLAIMS_NOTHING_BUILT.test(status)) continue;
  }

  // The spec's own file is the plan, not its implementation, even when
  // its Touches: lists the specs directory.
  const others = changed.filter((p) => p !== spec);
  const planned = new Set(entries.flatMap((e) => entryPaths(e.path, others)));
  const implemented = others.filter((p) => planned.has(p));
  if (implemented.length === 0) continue;

  // Every commit on the branch to change one of them, topological and
  // reversed, so an ancestor always comes before its descendants and the
  // first is where implementation began.
  const listed = git([
    "rev-list",
    "--reverse",
    "--topo-order",
    `${mergeBase}..${head}`,
    "--",
    ...implemented,
  ])
    .split("\n").filter(Boolean);
  // Less a merge that only brings in what a parent already had. git lists
  // a merge whose path matches only a parent outside the range: the
  // branch's merge of main, once a later merge has moved the merge base
  // past it, so main's own change read as this branch implementing the
  // spec, before any review recorded after that merge (barwise-nhk).
  const changing = listed.filter((c) => !passesThrough(c, implemented));
  const first = changing[0];
  if (!first) refuse(`the diff changes ${implemented[0]} but no commit on the branch does.`);
  const id = spec.slice(spec.lastIndexOf("/") + 1);
  // The path that commit itself changed: implemented[0] is only the first
  // in the diff's order, and on PR #1014 named a file the commit did not
  // touch (barwise-hi3). `-m` reads a merge against each parent.
  const touchedFirst = new Set(
    git([
      "diff-tree",
      "-r",
      "-m",
      "--no-commit-id",
      "--name-only",
      "-z",
      first,
      "--",
      ...implemented,
    ])
      .split("\u0000").filter(Boolean),
  );
  const at = `first change to its Touches: is ${short(first)} (${
    implemented.find((p) => touchedFirst.has(p)) ?? implemented[0]
  })`;

  const line = header(text, "Plan-reviewed");
  if (line === undefined) {
    failures.push(`${id}: no Plan-reviewed: line; ${at}.`);
    continue;
  }
  const names = line.replace(/^\S+/, "");
  if (
    !/(?<![\w-])code-review(?![\w-])/.test(names) || !/(?<![\w-])pr-review(?![\w-])/.test(names)
  ) {
    failures.push(
      `${id}: Plan-reviewed: "${line}" must name both reviews, \`code-review\` and \`pr-review\`, `
        + `in a parenthetical; ${at}.`,
    );
    continue;
  }
  const sha = /^([0-9a-f]{7,40})\b/.exec(line)?.[1];
  const reviewed = sha && resolveCommit(sha);
  if (!reviewed) {
    failures.push(`${id}: Plan-reviewed: "${line}" names no commit in this repository; ${at}.`);
    continue;
  }
  // Each changing commit, not only the first: one on a side line merged
  // in later can precede the review while the first does not.
  const early = changing.find((c) =>
    c === reviewed || !gitAnswers(["merge-base", "--is-ancestor", reviewed, c])
  );
  if (early !== undefined) {
    failures.push(
      `${id}: Plan-reviewed: names ${short(reviewed)}, which does not precede ${
        short(early)
      }, a change to its Touches: (the ${at}). The plan must be reviewed before it is implemented.`,
    );
    continue;
  }
  if (!holds(reviewed, spec)) {
    failures.push(
      `${id}: Plan-reviewed: names ${short(reviewed)}, which does not contain the spec.`,
    );
    continue;
  }
  // Against the parent of each commit where a line of implementation
  // began -- one with no other changing commit among its ancestors: F, and
  // the start of any side line merged in. A side line cut after the review
  // can rewrite the plan before implementing it while F still sees the
  // reviewed body. The parent, not the commit: comparing with F itself
  // failed a spec amended in its first implementation commit while passing
  // the same amendment one commit later (#721, measured).
  const starts = changing.filter((c) =>
    !changing.some((d) => d !== c && gitAnswers(["merge-base", "--is-ancestor", d, c]))
  );
  // The line itself must stand at the parent of each start, on that
  // start's own lineage: a line added alongside or after the code can name
  // an earlier commit and still have been written after the fact. Read per
  // lineage rather than by walking the spec's flattened log, where a stale
  // side line sorted late reads as a removal. A spec missing at a parent is
  // the drift check's below.
  const unrecorded = starts.find((c) =>
    holds(`${c}^`, spec) && header(read(`${c}^`, spec), "Plan-reviewed") === undefined
  );
  if (unrecorded !== undefined) {
    failures.push(
      `${id}: the Plan-reviewed: line is not in the spec at the parent of ${
        short(unrecorded)
      }, where implementation began (the ${at}); a review recorded after the code began is not before it.`,
    );
    continue;
  }
  const plan = specBody(read(reviewed, spec));
  const drifted = starts.find((c) =>
    !holds(`${c}^`, spec) || specBody(read(`${c}^`, spec)) !== plan
  );
  if (drifted !== undefined) {
    failures.push(
      `${id}: the plan changed between the reviewed ${short(reviewed)} and ${
        short(drifted)
      }, where implementation began (the ${at}); the review covers the plan it read.`,
    );
    continue;
  }
  checked.push(`${id} (reviewed at ${short(reviewed)}, first change ${short(first)})`);
}

if (failures.length > 0) {
  console.error(`check:plan-review: FAIL -- ${failures.length} spec(s) implemented before review:`);
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "Run /code-review and /pr-review on the spec, commit `Plan-reviewed: <that commit> "
      + "(code-review, pr-review)` in its header, then implement (spec-writer, step 8).",
  );
  process.exit(1);
}
console.log(
  checked.length > 0
    ? `check:plan-review: OK -- ${checked.join("; ")}.`
    : `check:plan-review: OK -- ${named.length} spec(s) named, none implemented here before a `
      + `recorded review was due (${changed.length} changed file(s)).`,
);
