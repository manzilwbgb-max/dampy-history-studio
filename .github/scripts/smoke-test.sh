#!/usr/bin/env bash
# Installs the APK on the running emulator, opens it and checks that the web app loads.
set -euo pipefail
APK="$1"
PKG=com.dampy.history
OUT=smoke-test
mkdir -p "$OUT"

adb install -r "$APK"
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity"
sleep 30

adb exec-out screencap -p > "$OUT/01-home.png"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || true
adb logcat -d > "$OUT/logcat-full.txt" || true
adb logcat -d -s DampyWeb:V AndroidRuntime:E > "$OUT/logcat-app.txt" || true

status=0
if ! adb shell pidof "$PKG" >/dev/null; then
  echo "FAIL: the app is not running after launch"
  status=1
fi
if grep -q "FATAL EXCEPTION" "$OUT/logcat-full.txt"; then
  echo "FAIL: the app crashed"
  grep -A 20 "FATAL EXCEPTION" "$OUT/logcat-full.txt" | head -n 40
  status=1
fi
if grep -E "Uncaught|ReferenceError|TypeError|SyntaxError" "$OUT/logcat-app.txt"; then
  echo "FAIL: the web page reported script errors"
  status=1
fi
if grep -q "DAMPY" "$OUT/ui.xml" 2>/dev/null; then
  echo "OK: the DAMPY page is showing"
else
  echo "WARN: could not confirm the page text from the screen dump"
fi

# Leave the app with the back button, open it again and take a second screenshot.
adb shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
sleep 2
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
sleep 5
adb exec-out screencap -p > "$OUT/02-after-reopen.png"
if ! adb shell pidof "$PKG" >/dev/null; then
  echo "FAIL: the app did not reopen"
  status=1
fi

echo "---- app log ----"
cat "$OUT/logcat-app.txt" | tail -n 60
exit $status
