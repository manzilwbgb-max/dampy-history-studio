#!/usr/bin/env bash
# Check public signer identity only; the keystore and passwords never enter this script.
set -euo pipefail
apk="$1"
expected="$(printf '%s' "$2" | tr -d '[:space:]:' | tr '[:upper:]' '[:lower:]')"
if [[ ! "$expected" =~ ^[a-f0-9]{64}$ ]]; then
  echo 'A 64-hex SHA-256 signing-certificate fingerprint is required.' >&2
  exit 1
fi
bt="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -n 1)"
if ! report="$("$bt/apksigner" verify --verbose --print-certs "$apk" 2>&1)"; then
  echo 'APK signature verification failed:' >&2
  printf '%s\n' "$report" >&2
  exit 1
fi
report="$(printf '%s\n' "$report" | tr -d '\r')"
grep -Eq '^Number of signers:[[:space:]]+1[[:space:]]*$' <<< "$report" ||
  { echo 'Expected exactly one APK signer.' >&2; exit 1; }
# apksigner versions use both "Signer #1 ..." and scheme-specific "V2 Signer: ..." output.
mapfile -t signers < <(printf '%s\n' "$report" | sed -nE 's/^(Signer #[0-9]+|V[0-9]+([.][0-9]+)? Signer( #[0-9]+)?):?[[:space:]]+certificate SHA-256 digest:[[:space:]]+([[:xdigit:]]{64})[[:space:]]*$/\4/p' | tr '[:upper:]' '[:lower:]' | sort -u)
[[ "${#signers[@]}" -eq 1 ]] || { echo 'A production APK must have one matching signer.' >&2; exit 1; }
[[ "${signers[0]}" == "$expected" ]] || { echo 'APK signer does not match the expected signing-certificate fingerprint.' >&2; exit 1; }
if grep -Eiq 'certificate DN:.*CN[[:space:]]*=[[:space:]]*["'\'']?Android Debug' <<< "$report"; then
  echo 'An Android debug certificate must not sign a production APK.' >&2
  exit 1
fi
echo 'PASS: APK checks for signature integrity, a non-debug key, and the expected single signer.'
