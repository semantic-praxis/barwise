/**
 * The merge hook refuses a merge that is unpinned, not a plain `merge`,
 * automatic, or lacking a verdict comment on the pinned head
 * (merge-delegation decision 2; adr-batch10-enforcers.spec.md, WS5).
 * Driven as Claude Code drives it: JSON on stdin, the verdict in the exit
 * code. `gh` is a stub first on PATH that serves canned comments.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, "..", "hooks", "merge-guard.mjs");
const ROOT = join(HERE, "..", "..", "..");
const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

const dir = mkdtempSync(join(tmpdir(), "merge-guard-"));
const CALLS = join(dir, "calls.log");
const COMMENTS = join(dir, "comments.jsonl");
writeFileSync(
  join(dir, "gh"),
  `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(CALLS)}, process.argv.slice(2).join(" ") + "\\n");
if (process.env.GH_STUB_FAIL) process.exit(1);
if (process.env.GH_STUB_HANG) setTimeout(() => {}, 60_000);
else process.stdout.write(fs.existsSync(${JSON.stringify(COMMENTS)}) ? fs.readFileSync(${
    JSON.stringify(COMMENTS)
  }, "utf8") : "");
`,
);
chmodSync(join(dir, "gh"), 0o755);

/**
 * What the API returns, as the hook's --jq prints it: each comment's first
 * line and its author's association. A string is a comment by the owner;
 * an object names the association itself.
 */
function comments(...items) {
  const rows = items.map((i) =>
    typeof i === "string" ? { body: i, author_association: "OWNER" } : i
  );
  writeFileSync(COMMENTS, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(CALLS, "");
}
const verdict = (sha, v = "**merge**") => `Review verdict on head ${sha}: ${v}.`;

function run(input, env = {}) {
  return spawnSync(process.execPath, [HOOK], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env },
  });
}
const tool = (over = {}) => ({
  tool_name: "mcp__github__merge_pull_request",
  tool_input: {
    owner: "o",
    repo: "r",
    pullNumber: 7,
    merge_method: "merge",
    expectedHeadSha: SHA,
    ...over,
  },
});
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const PINNED = `gh pr merge 7 -R o/r --merge --match-head-commit ${SHA}`;

function refused(input, reason, env) {
  const r = run(input, env);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, reason);
}

test("refuses a merge call with no head pin [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(tool({ expectedHeadSha: undefined }), /no head pin/);
});

test("refuses a pin that is not a full sha [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(tool({ expectedHeadSha: SHA.slice(0, 8) }), /no head pin/);
});

for (const method of ["squash", "rebase", undefined]) {
  test(`refuses merge_method ${method ?? "absent"} [adr:merge-delegation#pinned-merge]`, () => {
    comments(verdict(SHA));
    refused(tool({ merge_method: method }), /method must be exactly `merge`/);
  });
}

test("refuses enable_pr_auto_merge outright [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(
    {
      tool_name: "mcp__github__enable_pr_auto_merge",
      tool_input: { owner: "o", repo: "r", pullNumber: 7 },
    },
    /auto-merge/,
  );
});

test("refuses gh pr merge --auto [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash(`${PINNED} --auto`), /auto-merge/);
});

test("refuses gh pr merge without --match-head-commit [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash("gh pr merge 7 -R o/r --merge"), /no head pin/);
});

for (const flag of ["--squash", "-s", "--rebase", "-r"]) {
  test(`refuses gh pr merge ${flag} [adr:merge-delegation#pinned-merge]`, () => {
    comments(verdict(SHA));
    refused(
      bash(`gh pr merge 7 -R o/r ${flag} --match-head-commit ${SHA}`),
      /method must be exactly/,
    );
  });
}

test("refuses gh pr merge naming --merge and --squash together [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash(`${PINNED} --squash`), /method must be exactly/);
});

test("refuses gh pr merge with no method flag [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash(`gh pr merge 7 -R o/r --match-head-commit ${SHA}`), /method must be exactly/);
});

test("refuses a gh api merge without the pin or with another method [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash("gh api -X PUT repos/o/r/pulls/7/merge -f merge_method=merge"), /no head pin/);
  refused(
    bash(`gh api -X PUT repos/o/r/pulls/7/merge -f merge_method=squash -f sha=${SHA}`),
    /method must be exactly/,
  );
});

test("sees a merge inside bash -c and after an env prefix [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(
    bash(`bash -c 'gh pr merge 7 -R o/r --squash --match-head-commit ${SHA}'`),
    /method must be/,
  );
  refused(bash("GH_TOKEN=x gh pr merge 7 -R o/r --merge"), /no head pin/);
});

test("refuses a merge with no verdict comment [adr:merge-delegation#pinned-merge]", () => {
  comments("Some other comment");
  refused(tool(), /no comment by an author with write access on o\/r#7 reads/);
  assert.match(readFileSync(CALLS, "utf8"), /repos\/o\/r\/issues\/7\/comments --paginate/);
});

test("refuses a verdict naming a different head [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(OTHER));
  refused(tool(), /no comment by an author with write access on o\/r#7 reads/);
});

test("refuses a verdict that is not merge [adr:merge-delegation#pinned-merge]", () => {
  for (const v of ["**do not merge**", "**merge after**", "**cannot tell**"]) {
    comments(verdict(SHA, v));
    refused(tool(), /latest verdict on that head is/);
  }
});

test("reads verdicts as check:merge-record reads them (barwise-7k4.dc7) [adr:merge-delegation#pinned-merge]", () => {
  // A head given as a prefix of 7 or more characters names the pinned head;
  // the same characters from inside it do not. MIXED varies its digits so
  // that a match anywhere but the start cannot pass for one.
  const MIXED = "0123456789abcdef0123456789abcdef01234567";
  const pinned = tool({ expectedHeadSha: MIXED });
  comments(verdict(MIXED.slice(0, 7)));
  assert.equal(run(pinned).status, 0);
  comments(verdict(MIXED.slice(0, 7).toUpperCase()));
  assert.equal(run(pinned).status, 0);
  comments(verdict(MIXED.slice(3, 10)));
  refused(pinned, /no comment by an author with write access on o\/r#7 reads/);
  comments(verdict(MIXED.slice(0, 6)));
  refused(pinned, /no comment by an author with write access/);
  // A verdict from someone without write access does not count, and does
  // not override one that does.
  comments({ body: verdict(SHA), author_association: "NONE" });
  refused(tool(), /no comment by an author with write access on o\/r#7 reads/);
  comments(verdict(SHA), {
    body: verdict(SHA, "**do not merge**"),
    author_association: "CONTRIBUTOR",
  });
  assert.equal(run(tool()).status, 0);
  comments({ body: verdict(SHA), author_association: "COLLABORATOR" });
  assert.equal(run(tool()).status, 0);
});

test("a writer's verdict line that does not read as a verdict refuses (barwise-7k4.dc7) [adr:merge-delegation#pinned-merge]", () => {
  // check:merge-record passes over such a line; before a merge, a refusal
  // worded off the grammar must not leave the earlier merge standing.
  comments(verdict(SHA), verdict(SHA, "**do not merge** (CI red)"));
  refused(tool(), /latest verdict on that head is a line that does not read as one of the five/);
  comments(verdict(SHA), `**Review verdict on head ${SHA.slice(0, 8)}**: lgtm.`);
  refused(tool(), /does not read as one of the five/);
  // Only on this head, and only from a writer.
  comments(verdict(SHA), verdict(OTHER, "**do not merge** (CI red)"));
  assert.equal(run(tool()).status, 0);
  comments(verdict(SHA), {
    body: verdict(SHA, "**do not merge** (CI red)"),
    author_association: "NONE",
  });
  assert.equal(run(tool()).status, 0);
});

test("the hook's --jq keeps each comment's first line and author (barwise-7k4.dc7) [adr:merge-delegation#pinned-merge]", () => {
  // The stub gh above serves rows already shaped; this runs the filter the
  // hook passes to gh through jq, which gh embeds, so a broken filter fails
  // here and not on every real merge.
  const source = readFileSync(HOOK, "utf8");
  // The source holds the filter as a single-quoted string literal; its one
  // escape is the \\ that gives jq its \n.
  const filter = source.match(/"--jq",\s*'([^']+)'/)?.[1]?.replaceAll("\\\\", "\\");
  assert.ok(filter, "the hook's --jq filter was not found in its source");
  const jq = spawnSync("jq", ["-r", filter], {
    encoding: "utf8",
    input: JSON.stringify([
      { body: `${verdict(SHA)}\nmore`, author_association: "OWNER", id: 1 },
      { body: null, author_association: "NONE" },
    ]),
  });
  assert.equal(jq.error, undefined, "jq is not on PATH; this test needs it");
  assert.equal(jq.status, 0, jq.stderr);
  assert.deepEqual(jq.stdout.trim().split("\n").map((l) => JSON.parse(l)), [
    { body: verdict(SHA), author_association: "OWNER" },
    // jq splits "" into no lines, so an empty body comes back as null,
    // which verdictOn reads as no verdict.
    { body: null, author_association: "NONE" },
  ]);
});

test("a later non-merge verdict on the same head overrides an earlier merge [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA), verdict(SHA, "**do not merge**"));
  refused(tool(), /latest verdict/);
});

test("an unreadable API blocks with exit 2 and says so [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(tool(), /could not read the comments/, { GH_STUB_FAIL: "1" });
  writeFileSync(COMMENTS, "not json\n");
  refused(tool(), /could not read the comments/);
  // gh absent: PATH holds only the directory of node, which has no gh.
  comments(verdict(SHA));
  const noGh = join(mkdtempSync(join(tmpdir(), "merge-guard-nogh-")), "node");
  writeFileSync(noGh, "");
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(tool()),
    encoding: "utf8",
    env: { ...process.env, PATH: dirname(noGh) },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /could not read the comments/);
});

test("a gh read that does not answer blocks with exit 2, naming the read [adr:merge-delegation#pinned-merge]", () => {
  // Left to the harness's hook timeout, the merge might go ahead unchecked
  // (barwise-me4). Both reads: the comments, and the pull request a
  // `gh pr merge` with no number names.
  comments(verdict(SHA));
  const started = Date.now();
  refused(
    tool(),
    /`gh api repos\/o\/r\/issues\/7\/comments` did not answer within 15 seconds, so the review comments of o\/r#7 cannot be confirmed/,
    {
      GH_STUB_HANG: "1",
    },
  );
  refused(
    bash(`gh pr merge feat --merge --match-head-commit ${SHA}`),
    /`gh pr view` did not answer within 15 seconds, so which pull request this merges is unknown/,
    {
      GH_STUB_HANG: "1",
    },
  );
  assert.ok(Date.now() - started < 60_000, "the guard waited on gh past its own limit");
});

test("allows a pinned merge with a verdict on that head [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  const r = run(tool());
  assert.equal(r.status, 0, r.stderr);
});

test("allows both verdict spellings and the gh forms [adr:merge-delegation#pinned-merge]", () => {
  comments(`**Review verdict on head ${SHA}**: **merge**.`);
  assert.equal(run(tool()).status, 0);
  comments(`Review verdict on head ${SHA}: merge.`);
  assert.equal(run(bash(PINNED)).status, 0);
  assert.equal(
    run(bash(`gh api -X PUT repos/o/r/pulls/7/merge -f merge_method=merge -f sha=${SHA}`)).status,
    0,
  );
  assert.equal(
    run(bash(`gh pr merge https://github.com/o/r/pull/7 -m --match-head-commit=${SHA}`)).status,
    0,
  );
});

test("allows an Owner-directed merge with no verdict, and only with the line [adr:merge-delegation#pinned-merge]", () => {
  comments("no verdict here");
  const msg = "Merge #7\n\nOwner-directed: owner said merge";
  assert.equal(run(tool({ commit_message: msg })).status, 0);
  assert.equal(run(bash(`${PINNED} --body '${msg}'`)).status, 0);
  refused(tool({ commit_message: "mentions Owner-directed: inline" }), /no comment/);
});

test("Owner-directed does not excuse a missing pin or a squash [adr:merge-delegation#pinned-merge]", () => {
  comments("none");
  const commit_message = "Owner-directed: yes";
  refused(tool({ commit_message, expectedHeadSha: undefined }), /no head pin/);
  refused(tool({ commit_message, merge_method: "squash" }), /method must be/);
});

test("ignores other tools and commands that only mention a merge", () => {
  comments();
  for (
    const i of [
      { tool_name: "mcp__github__get_commit", tool_input: {} },
      { tool_name: "Read", tool_input: { file_path: "x" } },
      bash("npm run build && git status"),
      bash('git commit -m "docs: explain gh pr merge --squash"'),
      bash('echo "gh pr merge 7"'),
      bash("gh pr view 7"),
      bash("gh api repos/o/r/pulls/7"),
    ]
  ) {
    const r = run(i);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
  }
});

test("input it cannot read is reported without blocking: exit 1", () => {
  const r = run("not json");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /could not read/);
});

test("settings.json registers the hook for the MCP merge tools and Bash [adr:merge-delegation#pinned-merge]", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, ".claude", "settings.json"), "utf8"));
  const entries = settings.hooks.PreToolUse.filter((e) =>
    e.hooks.some((h) => h.type === "command" && h.command.includes("hooks/merge-guard.mjs"))
  );
  for (
    const name of [
      "mcp__github__merge_pull_request",
      "mcp__github__enable_pr_auto_merge",
      "Bash",
    ]
  ) {
    assert.ok(
      entries.some((e) => new RegExp(`^(?:${e.matcher})$`).test(name)),
      `no PreToolUse entry running merge-guard.mjs matches ${name}`,
    );
  }
  assert.ok(
    entries.every((e) =>
      e.hooks.every((h) => h.command.startsWith("env -u BARWISE_EXIT_DIR node "))
    ),
  );
});

test("sees a merge whose repo flag precedes the subcommand [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash("gh pr -R o/r merge 5 --squash"), /method must be exactly/);
  refused(bash(`gh pr --repo o/r merge 5 --squash --match-head-commit ${SHA}`), /method must be/);
  const ok = run(bash(`gh pr -R o/r merge 7 --merge --match-head-commit ${SHA}`));
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(readFileSync(CALLS, "utf8"), /repos\/o\/r\/issues\/7\/comments/);
});

test("sees gh by path, in $( ) and in backticks [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash("/usr/bin/gh pr merge 5 -R o/r --squash"), /method must be/);
  refused(bash("x=$(gh pr merge 5 -R o/r --squash)"), /method must be/);
  refused(bash("echo `gh pr merge 5 -R o/r --squash`"), /method must be/);
  refused(bash("echo $(gh pr merge 5 -R o/r --squash)"), /method must be/);
});

test("sees a merge in a double-quoted substitution and behind one in an argument [adr:merge-delegation#pinned-merge]", () => {
  // Unguarded until barwise-hig (2026-12-11): a substitution ended the
  // segment it sat in, so the first hid its gh call and the second cut the
  // call before its method and fields.
  comments(verdict(SHA));
  refused(bash('X="$(gh pr merge 5 -R o/r --squash)"'), /method must be/);
  refused(bash('echo "merged: `gh pr merge 5 -R o/r --squash`"'), /method must be/);
  refused(
    bash(
      `gh api -X PUT "repos/$(git config --get x.slug)/pulls/7/merge" -f merge_method=merge -f sha=${SHA}`,
    ),
    /could not tell which pull request/,
  );
  refused(
    bash('gh api "repos/o/r/pulls/$(cat n)/merge" -f merge_method=squash'),
    /method must be exactly/,
  );
  refused(
    bash('gh api -X PUT "repos/o/r/pulls/$(cat /tmp/pr-number)/merge" -f merge_method=squash'),
    /method must be exactly/,
  );
  refused(bash("cat <(gh pr merge 5 -R o/r --squash)"), /method must be/);
});

test("a body in double-quoted backticks is read as bash reads it [adr:merge-delegation#pinned-merge]", () => {
  comments("no verdict here");
  const r = run(
    bash(`X="\`${PINNED} --body \\"Owner-directed: owner said merge\\"\`"`),
  );
  assert.equal(r.status, 0, r.stderr);
});

test("a command too deeply nested to read is refused, not passed [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(
    bash("$(".repeat(20_000) + "gh pr merge 5 -R o/r --squash"),
    /could not be read for a gh call/,
  );
});

test("refuses a GraphQL merge mutation outright [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  for (const m of ["mergePullRequest", "enablePullRequestAutoMerge"]) {
    refused(
      bash(
        `gh api graphql -f query='mutation { ${m}(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      ),
      /GraphQL/,
    );
  }
  assert.equal(run(bash("gh api graphql -f query='{ viewer { login } }'")).status, 0);
});

test("a heredoc body, a quoted message and a grep pattern are not commands [adr:merge-delegation#pinned-merge]", () => {
  comments();
  for (
    const command of [
      "cat <<EOF > f.md\nsteps:\ngh pr merge 5 --squash\nEOF",
      "cat <<'EOF' > f.md\ngh pr merge 5\nEOF\nls",
      'cat <<"END"\ngh pr merge 5\nEND',
      "cat <<-EOF\n\tgh pr merge 5\n\tEOF",
      'git commit -m "fix: gh pr merge 5 --squash was allowed\n\ngh pr merge 6"',
      'grep "gh pr merge" docs/x.md',
    ]
  ) {
    const r = run(bash(command));
    assert.equal(r.status, 0, `${command}: ${r.stderr}`);
  }
});

test("a merge after a heredoc is still seen [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash("cat <<EOF > f\nbody\nEOF\ngh pr merge 5 -R o/r --squash"), /method must be/);
});

test("the pin refusal says the pin must be a literal sha [adr:merge-delegation#pinned-merge]", () => {
  comments(verdict(SHA));
  refused(bash('gh pr merge 7 -R o/r --merge --match-head-commit "$SHA"'), /must be a literal/);
  refused(
    bash("gh pr merge 7 -R o/r --merge --match-head-commit $(git rev-parse HEAD)"),
    /must be a literal/,
  );
});

test("--disable-auto, --help and the is-merged GET are not merges", () => {
  comments();
  for (
    const command of [
      "gh pr merge 5 -R o/r --disable-auto",
      "gh pr merge --help",
      "gh api repos/o/r/pulls/1/merge",
    ]
  ) {
    const r = run(bash(command));
    assert.equal(r.status, 0, `${command}: ${r.stderr}`);
  }
  refused(bash("gh api --method PUT repos/o/r/pulls/1/merge"), /no head pin/);
  refused(bash("gh api repos/o/r/pulls/1/merge --input body.json"), /no head pin/);
});
