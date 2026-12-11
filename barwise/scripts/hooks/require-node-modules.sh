#!/bin/sh
# Refuse, by name, a hook that is about to need the installed tools in a
# checkout that has none. Called from barwise/ by .husky/pre-commit, and by
# .husky/pre-push once it knows it has a commit to check; $1 is the hook.
#
# Without this, `npx lint-staged` in a checkout with no barwise/node_modules
# fetches lint-staged from the registry -- going around `.npmrc`'s
# supply-chain settings -- and `npm run` fails partway on a missing command.
# A linked worktree is the usual case: `git worktree add` copies no
# node_modules (barwise-qma, docs/specs/hooks-in-worktrees.spec.md).
#
# The test is npm's hidden lockfile, which an install writes when it
# completes, not the directory: an install stopped partway leaves a
# node_modules without lint-staged in it, and npx would fetch it all the
# same.
if [ -f node_modules/.package-lock.json ]; then
  exit 0
fi
checkout=$(dirname "${PWD}")
echo "${1:-hook}: cannot run in ${checkout}: barwise/node_modules is missing or incomplete." >&2
echo "  Install it with:  npm --prefix barwise ci" >&2
echo "  Or skip this hook on purpose with --no-verify." >&2
exit 1
