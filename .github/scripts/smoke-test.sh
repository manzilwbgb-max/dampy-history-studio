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

# Require a real live app process; tolerate transient adb pidof command failures by checking ps too.
app_running() {
  local p
  p=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)
  if [[ "$p" =~ ^[0-9]+([[:space:]][0-9]+)*$ ]]; then return 0; fi
  adb shell ps -A 2>/dev/null | tr -d '\r' | awk -v pkg="$PKG" '$NF == pkg {found=1} END {exit !found}'
}
wait_for_app() {
  for attempt in 1 2 3 4 5; do
    if app_running; then return 0; fi
    sleep 2
  done
  adb shell ps -A > "$OUT/processes.txt" 2>&1 || true
  adb shell dumpsys activity activities > "$OUT/activities.txt" 2>&1 || true
  return 1
}

adb exec-out screencap -p > "$OUT/01-home.png"
adb shell uiautomator dump /sdcard/ui.xml || true
adb pull /sdcard/ui.xml "$OUT/ui.xml" >/dev/null 2>&1 || true
adb logcat -d > "$OUT/logcat-full.txt" || true
adb logcat -d -s DampyWeb:V AndroidRuntime:E > "$OUT/logcat-app.txt" || true

status=0
if ! wait_for_app; then
  echo "FAIL: the app is not running after launch"
  status=1
fi
if grep -A 5 "FATAL EXCEPTION" "$OUT/logcat-full.txt" | grep -q "Process: $PKG"; then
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
  echo "FAIL: could not confirm DAMPY page text from the screen dump"
  status=1
fi

# Leave the app with the back button, open it again and take a second screenshot.
adb shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
sleep 2
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
sleep 5
adb exec-out screencap -p > "$OUT/02-after-reopen.png"
if ! wait_for_app; then
  echo "FAIL: the app did not reopen"
  status=1
fi

# Print small copies of the screenshots into the log so they can be checked without downloading artifacts.
python3 -m pip install --quiet pillow >/dev/null 2>&1 || true
for shot in "$OUT"/*.png; do
  python3 - "$shot" <<'PY' || true
import base64, io, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
w, h = im.size
pixels = im.resize((w // 8, h // 8)).getdata()
bright = sum(1 for r, g, b in pixels if r + g + b > 200) / len(pixels)
print(f"SCREENSHOT {sys.argv[1]} {w}x{h} non-dark share {bright:.1%}")
im.thumbnail((360, 800))
buf = io.BytesIO()
im.save(buf, "JPEG", quality=60)
data = base64.b64encode(buf.getvalue()).decode()
for i in range(0, len(data), 3000):
    print("IMG64 " + data[i:i + 3000])
print("IMG64END")
PY
done

echo "---- app log ----"
cat "$OUT/logcat-app.txt" | tail -n 60
exit $status
