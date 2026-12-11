#!/bin/bash
set -euo pipefail

# Web-session bootstrap: install the monorepo dependencies and the uv
# toolchain for the prompt-optimization lane. Local environments manage
# their own setup.
if [[ "${CLAUDE_CODE_REMOTE:-}" != "true" ]]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR}/barwise"

# SessionStart hands this script a JSON payload on stdin whose `source` is one
# of startup, resume, clear, compact. Only `startup` is a cold container, where
# the install and the build do real work and their log is what a failure has to
# be read from. The other three re-run against a warm container, so the build is
# a cache hit -- measured at ~110ms, twelve "cache hit, replaying logs" lines and
# a FULL TURBO footer -- and that output is reprinted into the agent's context
# every resume and every compaction. Six resumes in one session paid for it six
# times to learn nothing.
#
# Read with a bounded `timeout`, never a bare `cat`: if the harness leaves the
# pipe open, an unbounded read hangs the whole session start. And skipped
# entirely on a TTY, so running this by hand (as the session-start-hook skill's
# validation step does) does not sit waiting for input.
payload=""
if [[ ! -t 0 ]]; then
  payload="$(timeout 2 cat 2>/dev/null || true)"
fi

# Parsed with bash's own regex rather than node or jq. `source` is a four-value
# enum in machine-written JSON, so there is nothing to escape, and this runs
# BEFORE `npm install` -- reaching for an interpreter here would make the
# verbosity decision depend on the thing the script exists to set up.
source_kind="unknown"
if [[ "${payload}" =~ \"source\"[[:space:]]*:[[:space:]]*\"([a-z]+)\" ]]; then
  source_kind="${BASH_REMATCH[1]}"
fi

# Loud is the default, and `unknown` deliberately lands there: a payload this
# script could not read must not silently choose the quiet path, for the same
# reason a gate that cannot see its input must not print PASS
# (docs/specs/gate-refusal-contract.spec.md).
quiet=0
case "${source_kind}" in
  resume | clear | compact) quiet=1 ;;
esac

# Quiet means "say nothing while it works", never "say nothing when it breaks":
# output is buffered and replayed to stderr on a non-zero exit, so a resume that
# actually fails is as legible as a cold start that does. Without that this
# would trade context for the ability to diagnose, which is the wrong trade.
run() {
  if ((quiet == 0)); then
    "$@"
    return
  fi
  local log status=0
  log="$(mktemp)"
  "$@" >"${log}" 2>&1 || status=$?
  if ((status != 0)); then
    cat "${log}" >&2
  fi
  rm -f "${log}"
  return "${status}"
}

# Append a line to CLAUDE_ENV_FILE once. SessionStart fires on resume, clear
# and compact as well as startup, and an unconditional append added the same
# PATH export on every fire, so a long session accumulated duplicates
# (barwise-1035). Matched as a whole fixed-string line, never a pattern.
persist_env() {
  grep -qxF -- "$1" "${CLAUDE_ENV_FILE}" 2>/dev/null || echo "$1" >>"${CLAUDE_ENV_FILE}"
}

# Select the Node that .nvmrc pins before anything runs npm. The container
# image puts Node 22 / npm 10 first on the PATH, CI reads .nvmrc (26), and the
# difference showed up twice: npm 10 strips the `libc` fields npm 11 wrote
# into package-lock.json, dirtying the tree on every start and resume, and
# every local ci:local ran its coverage gate on a Node CI never uses
# (docs/specs/session-node-pin.spec.md). The version is read, never copied,
# so .nvmrc stays its one home. nvm ships in the image and checks the
# download against the release's SHASUMS256.txt; it runs in a child bash
# because nvm.sh does not survive this script's `set -u`. `--no-use` is
# load-bearing twice over: without it, sourcing nvm.sh returns 3 when no
# default Node is installed yet (so an `&&` never reaches `nvm install`), and
# nvm reads the sourcing shell's positional arguments as its own. Both failed
# silently, exit 3 and no output, in the first draft of this block.
node_want="$(tr -d '[:space:]' <"${CLAUDE_PROJECT_DIR}/.nvmrc")"
export NVM_DIR="${NVM_DIR:-/opt/nvm}"
node_bin="${NVM_DIR}/versions/node/v${node_want}/bin"
if [[ ! -x "${node_bin}/node" && -s "${NVM_DIR}/nvm.sh" ]]; then
  # shellcheck disable=SC2016,SC2310  # $1 and NVM_DIR expand in the child
  # bash, not here; and `|| true` is deliberate, as for gitleaks below: the
  # read-back after this block is what reports a failed install.
  run bash -c 'source "${NVM_DIR}/nvm.sh" --no-use && nvm install "$1"' _ "${node_want}" || true
fi
if [[ -x "${node_bin}/node" ]]; then
  export PATH="${node_bin}:${PATH}"
  persist_env "export PATH=\"${node_bin}:\$PATH\""
fi
# Read back rather than trust the install: the wrong Node is the failure this
# block exists to prevent. Non-fatal like the tool installs below -- a session
# that starts degraded and says so beats one that cannot start -- but never
# silent, per docs/specs/gate-refusal-contract.spec.md.
#
# On the degraded path, install with `npm ci`, which never writes the
# lockfile: an older npm running `npm install` is exactly what stripped the
# `libc` fields, so falling back to it would reproduce the bug this block
# fixes whenever the pin is unavailable. The matched path keeps `npm
# install`, which leaves an existing node_modules in place on resume.
node_have="$(node --version 2>/dev/null || echo none)"
if [[ "${node_have}" == "v${node_want}" ]]; then
  run npm install --no-audit --no-fund
else
  echo "session-start: running Node ${node_have}, not v${node_want} from .nvmrc." \
    "Installing with npm ci so package-lock.json is left alone; ci:local will not match CI." >&2
  run npm ci --no-audit --no-fund
fi
run npm run build

# Wire the git hooks. `.npmrc` sets ignore-scripts=true, which suppresses the
# root `prepare` lifecycle along with every dependency's install script, so
# the `npm install` above never wires the hooks -- README's setup step says to run
# `npm run prepare` by hand, and this script was the one clone that did not.
# Every web session therefore committed without the pre-commit checks and
# pushed without `ci:local`, silently, because a push with no hook looks
# exactly like a push whose hook passed (barwise-950, barwise-1016).
#
# Then read the result back rather than trusting the exit status: an unset
# core.hooksPath is the failure this block exists to prevent, and it is
# reported loudly rather than as a quiet success. The config alone is not
# the property: it is shared by every worktree, and a checkout of a commit
# from before barwise/.githooks/ existed has no hook there, so git runs
# none (docs/specs/hooks-in-worktrees.spec.md). Read the file too. Non-fatal against `set -e`,
# like the tool installs below: a session without hooks can still work, and
# says so; a session that fails to start cannot.
# shellcheck disable=SC2310  # `run` inside `||` is deliberate: see gitleaks below.
run npm run prepare || true
hooks_path="$(git -C "${CLAUDE_PROJECT_DIR}" config --get core.hooksPath || true)"
if [[ "${hooks_path}" != "barwise/.githooks" ]]; then
  echo "session-start: git hooks NOT wired (core.hooksPath='${hooks_path}')." \
    "Commits skip pre-commit and pushes skip ci:local; run 'npm run prepare' from barwise/." >&2
elif [[ ! -x "${CLAUDE_PROJECT_DIR}/barwise/.githooks/pre-commit" ]]; then
  echo "session-start: git hooks NOT present in this checkout (no executable barwise/.githooks/pre-commit)." \
    "This branch predates the tracked hooks, so commits and pushes run none; merge or rebase onto main." >&2
fi
# The same `prepare` installs the tracker's merge driver
# (docs/specs/beads-merge-driver.spec.md). Read back the file as well as the
# config: `sh` on a missing wrapper exits 127 having written nothing, git
# keeps the current side of the tracker unmarked, and a `git add` then drops
# every issue the other side added.
merge_driver="$(git -C "${CLAUDE_PROJECT_DIR}" config --get merge.beads.driver || true)"
common_dir="$(git -C "${CLAUDE_PROJECT_DIR}" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
if [[ -z "${merge_driver}" ]]; then
  echo "session-start: tracker merge driver NOT installed (merge.beads.driver unset)." \
    "Merges of .beads/issues.jsonl fall back to a line merge; run 'npm run prepare' from barwise/." >&2
elif [[ "${merge_driver}" != *"/barwise-merge.sh\""* ]]; then
  # Another tool's registration (bd's own `bd merge`) runs a command this
  # clone may not have, which is the same unmarked loss as a missing file.
  echo "session-start: tracker merge driver is NOT barwise's (merge.beads.driver='${merge_driver}')." \
    "If that command is missing, a tracker merge leaves the file UNMARKED; run 'npm run prepare' from barwise/." >&2
elif [[ ! -f "${common_dir}/barwise-merge.sh" ]]; then
  echo "session-start: tracker merge driver NOT installed (registered, but ${common_dir}/barwise-merge.sh is missing)." \
    "A merge of .beads/issues.jsonl would leave the file UNMARKED, and a git add would drop the other side's issues;" \
    "run 'npm run prepare' from barwise/ before merging." >&2
fi

# The linter behind `npm run check:shell`, one of the 32 gates ci:local
# derives from ci.yml. GitHub's runners ship it and this container does not,
# so without this block the gate REFUSES (exit 2, per
# docs/specs/gate-refusal-contract.spec.md), a web session's pre-push run can
# never be fully green, and the container cannot lint the shell scripts this
# file is one of -- which is how an edit to this hook reaches CI unchecked.
#
# Do not start a comment line with the tool's own bare name: it is read as a
# DIRECTIVE and fails the file with SC1072/SC1073. The first draft of this
# comment did exactly that, and the gate this block installs is what caught
# it.
#
# Non-fatal on purpose, against the `set -e` above: it is a linter, and a
# bootstrap that dies on an apt hiccup costs the whole session rather than
# one gate. A refusal is the correct reading when it is genuinely absent.
#
# A fresh container can start with an EMPTY apt index, and then the install
# fails with "Unable to locate package" although the package exists -- so the
# gate refused on every push of a session until someone ran the update by
# hand (2026-10-12). The update runs only when the first install fails, so a
# container with a warm index pays nothing for it.
if ! command -v shellcheck >/dev/null 2>&1; then
  apt-get install -y --no-install-recommends shellcheck >/dev/null 2>&1 \
    || { apt-get update -qq >/dev/null 2>&1 \
      && apt-get install -y --no-install-recommends shellcheck >/dev/null 2>&1; } \
    || echo "session-start: shellcheck unavailable; check:shell will refuse (exit 2)." >&2
fi

# The secret scanner behind `npm run check:secrets`, pinned and digest-
# verified by the script (one home for the version, shared with ci.yml).
# Non-fatal for the same reason as the linter above.
# shellcheck disable=SC2310  # `set -e` being disabled inside `run` is the
# point on THIS line and only this one: gitleaks is non-fatal by design (see
# above), so the caller's `||` is what must see the status. `run` tracks its
# own with `status=$?` and returns it, so nothing is swallowed -- and the
# unconditional `run` calls earlier are NOT in an `||`, so there `set -e`
# still aborts the bootstrap as it did before.
run bash "${CLAUDE_PROJECT_DIR}/barwise/scripts/install-gitleaks.sh" \
  || echo "session-start: gitleaks unavailable; check:secrets will refuse (exit 2)." >&2

# A session clone arrives SHALLOW, and `check:secrets` refuses a history
# scan of one rather than reporting a clean bill of health over the few
# commits present -- so without this, one of the 32 gates cannot answer and
# `npm run ci:local` (the pre-push hook) can never be fully green. Deepening
# once costs a few seconds against a 7 MB pack. `--unshallow` errors on an
# already-complete clone, hence the guard. `check:spec-touches` needs its
# cutoff commit (touches-required.spec.md), which a shallow clone may not
# hold, so it refuses too when deepening fails.
# Assigned first rather than substituted inside the `if`: a command
# substitution in the condition masks its own exit status (SC2312), and with
# `set -e` a git that fails would otherwise read as "not shallow".
shallow="$(git -C "${CLAUDE_PROJECT_DIR}" rev-parse --is-shallow-repository || echo unknown)"
if [[ "${shallow}" == "true" ]]; then
  git -C "${CLAUDE_PROJECT_DIR}" fetch --unshallow --quiet \
    || echo "session-start: could not unshallow; check:secrets will refuse (exit 2), and so will check:spec-touches if its cutoff commit is missing." >&2
fi

# uv runs every Python call here (check:beads, the sqlglot tier, the DSPy
# lane), pinned and digest-verified by the script it shares with ci.yml
# (python-uv-widened WS4). It runs on EVERY start, warm ones included:
# ~/.local/bin survives in the cached container, and the old "install only
# when absent" kept the first uv a container fetched -- 0.11.32 against CI's
# 0.12.7 -- forever. At the pin the script exits at once; any other version
# is replaced, and a stray uvx removed. Non-fatal like gitleaks above:
# check:pins refuses (exit 2) when the uv that runs is not the pin.
# shellcheck disable=SC2310  # `run` inside `||` is deliberate: see gitleaks above.
run bash "${CLAUDE_PROJECT_DIR}/barwise/scripts/install-uv.sh" "${HOME}/.local/bin" \
  || echo "session-start: pinned uv unavailable; check:pins will refuse (exit 2)." >&2
# shellcheck disable=SC2016  # the single quotes are the point: this
# writes the literal ${HOME}/${PATH} expansion into the env file, to be
# resolved by the shell that later sources it. Expanding it here would
# bake in this session's paths.
persist_env 'export PATH="$HOME/.local/bin:$PATH"'
