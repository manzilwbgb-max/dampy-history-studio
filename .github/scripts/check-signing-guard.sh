#!/usr/bin/env bash
# Checks the release-signing guard in android/app/build.gradle without building anything:
# each case asks Gradle for a dry-run task graph. No key, password or APK is created.
#   bash .github/scripts/check-signing-guard.sh [android-dir]
# Exit 0 only when every case behaves as expected.
set -uo pipefail
android_dir="${1:-android}"
cd "$android_dir" || exit 2
failures=0
clean_env=(env -u DAMPY_RELEASE_KEYSTORE -u DAMPY_RELEASE_STORE_PASSWORD -u DAMPY_RELEASE_KEY_ALIAS
  -u DAMPY_RELEASE_KEY_PASSWORD -u DAMPY_ALLOW_DEBUG_SIGNED_RELEASE)

# expect <label> <pass|refuse> <text that a refusal must print> -- <env assignments...> -- <gradle args...>
expect() {
  local label="$1" outcome="$2" needle="$3"; shift 3
  [[ "$1" == "--" ]] && shift
  local vars=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do vars+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] && shift
  local log status
  log="$("${clean_env[@]}" "${vars[@]}" ./gradlew --no-daemon -q --dry-run "$@" 2>&1)"
  status=$?
  if [[ "$outcome" == pass && $status -eq 0 ]]; then
    echo "PASS  $label"
  elif [[ "$outcome" == refuse && $status -ne 0 && "$log" == *"$needle"* ]]; then
    echo "PASS  $label (refused: $needle)"
  else
    echo "FAIL  $label (exit $status, expected $outcome)"
    printf '%s\n' "$log" | grep -E 'GradleException|signing|Signing|BUILD|What went wrong' | head -n 5 | sed 's/^/      /'
    failures=$((failures + 1))
  fi
}

refusal='Release signing is not configured'
expect 'assembleRelease with no signing variables is refused' refuse "$refusal" -- -- assembleRelease
expect 'bundleRelease with no signing variables is refused' refuse "$refusal" -- -- bundleRelease
expect 'assemble (all variants) with no signing variables is refused' refuse "$refusal" -- -- assemble
expect 'assembleRelease with the opt-in set to 0 is refused' refuse "$refusal" -- DAMPY_ALLOW_DEBUG_SIGNED_RELEASE=0 -- assembleRelease
expect 'assembleRelease with the QA opt-in (=1) is allowed' pass '' -- DAMPY_ALLOW_DEBUG_SIGNED_RELEASE=1 -- assembleRelease
expect 'assembleDebug needs no signing variables' pass '' -- -- assembleDebug
expect 'assembleDebugAndroidTest needs no signing variables' pass '' -- -- assembleDebugAndroidTest
expect 'lint needs no signing variables' pass '' -- -- lint
expect 'a partial signing configuration is refused' refuse 'Incomplete release signing configuration' \
  -- DAMPY_RELEASE_KEYSTORE=/nonexistent/key.p12 -- assembleRelease
expect 'a missing keystore file is refused' refuse 'does not point to an existing file' \
  -- DAMPY_RELEASE_KEYSTORE=/nonexistent/key.p12 DAMPY_RELEASE_STORE_PASSWORD=x DAMPY_RELEASE_KEY_ALIAS=x DAMPY_RELEASE_KEY_PASSWORD=x \
  -- assembleRelease

if (( failures )); then
  echo "RESULT: $failures signing-guard case(s) did not behave as expected"
  exit 1
fi
echo 'RESULT: OK (no key or APK was created)'
