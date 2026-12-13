#!/usr/bin/env bash
set -Eeuo pipefail
release="$1"
debug="$2"
tests="$3"
out=smoke-test
mkdir -p "$out"
capture_failure() {
  adb exec-out screencap -p > "$out/native-export-failure.png" || true
  adb shell uiautomator dump /sdcard/dampy-native-failure.xml >/dev/null 2>&1 || true
  adb pull /sdcard/dampy-native-failure.xml "$out/native-export-ui.xml" >/dev/null 2>&1 || true
  adb logcat -d -s DampyWeb:V AndroidRuntime:E > "$out/native-export-logcat.txt" || true
}
trap capture_failure ERR
bash .github/scripts/smoke-test.sh "$release"

# The instrumentation APK targets the debug-signed build, not the production APK.
adb uninstall com.dampy.history >/dev/null
adb install "$debug"
adb install "$tests"
adb shell am instrument -w -r com.dampy.history.test/androidx.test.runner.AndroidJUnitRunner | tr -d '\r' | tee "$out/native-export-instrumentation.txt"
grep -Eq 'OK \(1 test\)' "$out/native-export-instrumentation.txt"
for name in dampy-android-export-qa.epub dampy-android-export-qa-6x9-no-bleed-interior.pdf; do
  remote="$(adb shell find /sdcard/Download /sdcard/Documents -type f -name "$name" 2>/dev/null | tr -d '\r' | head -n 1 || true)"
  test -n "$remote" || { echo "DocumentsUI did not persist $name in shared storage"; exit 1; }
  adb pull "$remote" "$out/$name"
done
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile
import re
base=Path("smoke-test")
with ZipFile(base/"dampy-android-export-qa.epub") as z:
    assert z.testzip() is None
    assert z.read("mimetype") == b"application/epub+zip"
    assert b"Native Save" in z.read("OEBPS/nav.xhtml")
    assert any(b"https://example.org/qa" in z.read(n) for n in z.namelist() if n.endswith(".xhtml"))
pdf=(base/"dampy-android-export-qa-6x9-no-bleed-interior.pdf").read_bytes()
assert pdf.startswith(b"%PDF-") and pdf.rstrip().endswith(b"%%EOF")
assert re.search(rb"/MediaBox\s*\[\s*0\s+0\s+432\s+648\s*\]",pdf)
assert b"/FontFile2" in pdf
print("PASS: Both Android document-picker saves persisted complete EPUB and 6 x 9 embedded-font PDF files.")
PY
