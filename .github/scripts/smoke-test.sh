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
adb shell uiautomator dump /sdcard/ui.xml || true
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
