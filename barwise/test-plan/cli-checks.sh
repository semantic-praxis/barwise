#!/usr/bin/env bash
#
# Real-use shakedown for the `barwise` CLI. Exercises every command against
# the shipped examples plus the fixtures in ./fixtures, asserting exit codes
# and key output. This is a bug-hunting harness, not a substitute for the
# unit/integration suites -- it drives the built bundle the way a user would.
#
# Usage:
#   test-plan/cli-checks.sh
#
# Environment:
#   BARWISE   Override the CLI invocation (default: node <repo>/packages/cli/
#             dist/bundle/index.cjs). E.g. BARWISE="barwise" to test an
#             installed binary, or BARWISE="node packages/cli/dist/index.js".
#   ANTHROPIC_API_KEY   If set, the transcript-import checks run (they call an
#             LLM). If unset, those checks are skipped, not failed.
#
# Exit code: 0 if every check passed, 1 if any failed, 2 on setup error.
#
set -u

# The CLI runs here expecting non-zero exits by design, and this script
# reads each status itself, so the session's exit recorder must not
# report them as hidden failures
# (docs/specs/masked-exit-report.spec.md, the declared opt-out).
unset BARWISE_EXIT_DIR

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "${SCRIPT_DIR}")"
FIX="${SCRIPT_DIR}/fixtures"
EX="${ROOT}/examples"
cd "${ROOT}" || exit 2

BUNDLE="${ROOT}/packages/cli/dist/bundle/index.cjs"
# A command, not a path -- so it lives in an array. Splitting the
# override once, here, is what lets every call site quote normally;
# holding it as a string forced 21 unquoted expansions and a
# file-wide SC2086 suppression that blinded the file to real ones.
read -ra BARWISE_CMD <<< "${BARWISE:-node ${BUNDLE}}"

# No override given means we are about to run the default bundle, so
# it had better exist. (This used to compare BARWISE against the
# default string, which only worked because the assignment above had
# already defaulted it -- `read -ra` does not, so the test says what
# it means now.)
if [[ -z "${BARWISE:-}" && ! -f "${BUNDLE}" ]]; then
  echo "CLI bundle not found at ${BUNDLE}."
  echo "Build it first:  npm run build && npm run --workspace=@barwise/cli bundle"
  echo "Or point BARWISE at another invocation (e.g. BARWISE=barwise)."
  exit 2
fi

PASS=0
FAIL=0
SKIP=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Colors only when stdout is a TTY.
if [[ -t 1 ]]; then G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; D=$'\033[2m'; N=$'\033[0m'
else G=""; R=""; Y=""; D=""; N=""; fi

# run <desc> -- <cmd...>   captures combined output in $OUT and exit in $RC.
run() {
  shift; [[ "$1" = "--" ]] && shift  # the description is the caller's; assertions carry their own
  OUT="$("$@" 2>&1)"; RC=$?
}
ok()   { PASS=$((PASS + 1)); printf "  %sPASS%s %s\n" "${G}" "${N}" "$1"; }
bad()  { FAIL=$((FAIL + 1)); printf "  %sFAIL%s %s\n     %s%s%s\n" "${R}" "${N}" "$1" "${D}" "$2" "${N}"; }
skip() { SKIP=$((SKIP + 1)); printf "  %sSKIP%s %s\n     %s%s%s\n" "${Y}" "${N}" "$1" "${D}" "$2" "${N}"; }

# assert_exit <desc> <expected-rc>
assert_exit() {
  if [[ "${RC}" = "$2" ]]; then ok "$1"; else bad "$1" "expected exit $2, got ${RC}: ${OUT%%$'\n'*}"; fi
}
# assert_ok_contains <desc> <needle>   (exit 0 AND output contains needle)
assert_ok_contains() {
  if [[ "${RC}" != 0 ]]; then bad "$1" "exit ${RC}: ${OUT%%$'\n'*}"
  elif printf '%s' "${OUT}" | grep -qiF -- "$2"; then ok "$1"
  else bad "$1" "missing '$2' in output"; fi
}
# assert_contains <desc> <needle>   (output contains needle, any exit)
assert_contains() {
  if printf '%s' "${OUT}" | grep -qiF -- "$2"; then ok "$1"
  else bad "$1" "missing '$2' in output"; fi
}

section() { printf "\n${D}== %s ==${N}\n" "$1"; }

CLEAN="${EX}/transcripts/clinic-appointments.orm.yaml"
SHOWCASE="${FIX}/constraints-showcase.orm.yaml"
EU_OK="${FIX}/external-uniqueness.orm.yaml"
EU_BAD="${FIX}/external-uniqueness-violation.orm.yaml"
BROKEN="${FIX}/broken.orm.yaml"

section "Smoke"
run "version" -- "${BARWISE_CMD[@]}" --version;        assert_exit "barwise --version" 0
run "help"    -- "${BARWISE_CMD[@]}" --help;            assert_ok_contains "barwise --help lists commands" "validate"

# Both built entry points carry a shebang, so both are meant to run without
# a `node` prefix. tsc and esbuild each write mode 644, and npm cannot set
# the bit on a bin target that does not exist yet at install time because
# dist/ is gitignored -- so a fresh clone produced a bin that failed with
# "Permission denied" (barwise-807). Checked here rather than in a unit test
# because only the release gate sees the real built artifacts.
for BIN in "${ROOT}/packages/cli/dist/index.js" "${BUNDLE}" \
  "${ROOT}/packages/mcp/dist/bundle/index.cjs"; do
  REL="${BIN#"${ROOT}"/}"
  if [[ ! -f "${BIN}" ]]; then
    skip "${REL} is executable" "not built"
  elif [[ -x "${BIN}" ]]; then
    ok "${REL} is executable"
  else
    # shellcheck disable=SC2012,SC2312  # BIN is a known literal, not a
    # glob or user input, and this only decorates a failure message;
    # stat spells the mode differently on GNU and BSD. The masked return
    # is the point too: the check has already failed, and an ls that also
    # fails should degrade the message, not the run.
    bad "${REL} is executable" "mode $(ls -l "${BIN}" | cut -d' ' -f1); shebang without the bit"
  fi
done
run "shebang-exec" -- "${BUNDLE}" --version
assert_exit "cli bundle runs directly, without a node prefix" 0

section "Validate"
run "v-clean" -- "${BARWISE_CMD[@]}" validate "${CLEAN}";          assert_ok_contains "validate clean model -> 0 errors" "0 error"
run "v-json"  -- "${BARWISE_CMD[@]}" validate "${CLEAN}" --format json
if [[ "${RC}" = 0 ]] && printf '%s' "${OUT}" | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8"))' 2>/dev/null; then
  ok "validate --format json emits valid JSON"
else
  bad "validate --format json emits valid JSON" "not parseable JSON (rc=${RC}): ${OUT%%$'\n'*}"
fi
run "v-broken" -- "${BARWISE_CMD[@]}" validate "${BROKEN}";        assert_exit "validate broken model exits 1" 1

section "Verbalize"
run "verb" -- "${BARWISE_CMD[@]}" verbalize "${CLEAN}";   assert_exit "verbalize clean model" 0
run "ce"   -- "${BARWISE_CMD[@]}" verbalize "${SHOWCASE}" --counterexamples
assert_ok_contains "verbalize --counterexamples emits probes" "Rules out:"

section "Query (incl. anchors)"
for q in entities fact-types constraints stats anchors; do
  run "q-${q}" -- "${BARWISE_CMD[@]}" query "${CLEAN}" "${q}"; assert_exit "query ${q}" 0
done
run "q-anchors-content" -- "${BARWISE_CMD[@]}" query "${CLEAN}" anchors
assert_ok_contains "query anchors names an anchor" "Reference mode"

section "Export (ddl, openapi, avro, dbt)"
for f in ddl openapi avro dbt; do
  run "x-${f}" -- "${BARWISE_CMD[@]}" export "${CLEAN}" --format "${f}"; assert_exit "export --format ${f}" 0
done

section "Diagram"
run "diag" -- "${BARWISE_CMD[@]}" diagram "${CLEAN}"; assert_ok_contains "diagram emits SVG" "<svg"

section "Describe"
run "desc" -- "${BARWISE_CMD[@]}" describe "${CLEAN}"; assert_exit "describe" 0

section "Diff"
run "diff" -- "${BARWISE_CMD[@]}" diff \
  "${ROOT}/packages/cli/tests/fixtures/simple.orm.yaml" \
  "${ROOT}/packages/cli/tests/fixtures/simple-modified.orm.yaml"
assert_exit "diff two models" 0

section "External uniqueness (WS4c)"
run "eu-ok"  -- "${BARWISE_CMD[@]}" validate "${EU_OK}";  assert_ok_contains "clean combination -> 0 errors" "0 error"
run "eu-bad" -- "${BARWISE_CMD[@]}" validate "${EU_BAD}"
assert_contains "shared combination -> violation" "External uniqueness constraint is violated"
run "eu-bad-rc" -- "${BARWISE_CMD[@]}" validate "${EU_BAD}"; assert_exit "violation exits 1" 1
run "eu-ce" -- "${BARWISE_CMD[@]}" verbalize "${EU_OK}" --counterexamples
assert_ok_contains "external-uniqueness counterexample present" "identifying combination"

section "Project (split -> validate manifest)"
# No "skip when the inputs are missing": the fixture is tracked beside this
# script, so a missing one is a broken checkout, and a skip would report the
# split as untested in a line nobody reads. The split fails on a missing
# input and the assertion below says so.
run "split" -- "${BARWISE_CMD[@]}" project split "${FIX}/split-fixture.orm.yaml" \
  --config "${FIX}/split-fixture.split.yaml" --out "${TMP}/proj"
assert_exit "project split" 0
run "split-validate" -- "${BARWISE_CMD[@]}" validate "${TMP}/proj/project.orm-project.yaml"
assert_ok_contains "split project validates (0 errors)" "0 error"

section "Transcript import (LLM -- needs ANTHROPIC_API_KEY)"
TRANSCRIPT="${EX}/transcripts/library-system.md"
if [[ -n "${ANTHROPIC_API_KEY:-}" ]] && [[ -f "${TRANSCRIPT}" ]]; then
  OUTYAML="${TMP}/library.orm.yaml"
  run "import" -- "${BARWISE_CMD[@]}" import transcript "${TRANSCRIPT}" \
    --output "${OUTYAML}" --alternatives --trail
  assert_exit "import transcript --alternatives --trail" 0
  if [[ -f "${OUTYAML}" ]]; then ok "model written"; else bad "model written" "missing ${OUTYAML}"; fi
  if [[ -f "${TMP}/library.trail.json" ]]; then ok "reasoning-trail sidecar written"
  else bad "reasoning-trail sidecar written" "missing ${TMP}/library.trail.json"; fi
  if [[ -f "${OUTYAML}" ]]; then
    run "import-validate" -- "${BARWISE_CMD[@]}" validate "${OUTYAML}"
    assert_exit "imported model validates (load + parse)" 0
  fi
else
  skip "transcript import" "ANTHROPIC_API_KEY unset or transcript missing"
fi

printf "\n%s----------------------------------------%s\n" "${D}" "${N}"
printf "Passed: ${G}%d${N}   Failed: ${R}%d${N}   Skipped: ${Y}%d${N}\n" "${PASS}" "${FAIL}" "${SKIP}"
[[ "${FAIL}" -eq 0 ]]
