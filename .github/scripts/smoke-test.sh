#!/usr/bin/env bash
# Require a live process and a drawable local dashboard on each cold launch.
set -euo pipefail
APK="$1"
PKG=com.dampy.history
OUT="${SMOKE_OUT_DIR:-smoke-test}"
mkdir -p "$OUT"
# Fail on existing installations by default so stale drafts cannot mask clean-install regressions.
if [[ "${UPGRADE_MODE:-0}" == "1" ]]; then
  adb install -r "$APK"
else
  adb install "$APK"
fi

app_running() {
  local p
  p=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)
  if [[ "$p" =~ ^[0-9]+([[:space:]][0-9]+)*$ ]]; then return 0; fi
  adb shell ps -A 2>/dev/null | tr -d '\r' | awk -v pkg="$PKG" '$NF == pkg {found=1} END {exit !found}'
}

check_launch() {
  local label="$1" ready=1 i app_log="$OUT/$1-app.txt" full_log="$OUT/$1-logcat.txt"
  local pre_ss cur_ss app_pid apm
  apm="$(adb shell settings get global airplane_mode_on | tr -d '\r')"
  test "$apm" = 1 || { echo "FAIL: $label expected airplane_mode_on=1, got $apm"; return 1; }
  pre_ss="$(adb shell pidof system_server 2>/dev/null | tr -d '\r' || true)"
  test -n "$pre_ss" || { echo "FAIL: $label could not read system_server pid"; return 1; }
  if [[ -n "${EXPECTED_SYS_SERVER:-}" ]]; then
    test "$pre_ss" = "$EXPECTED_SYS_SERVER" || { echo "FAIL: $label system_server changed ($EXPECTED_SYS_SERVER -> $pre_ss)"; return 1; }
  else
    EXPECTED_SYS_SERVER="$pre_ss"
  fi
  adb shell am force-stop "$PKG"
  local pre_pid
  pre_pid="$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)"
  test -z "$pre_pid" || { echo "FAIL: $label force-stop left pid $pre_pid alive"; return 1; }
  adb logcat -c
  adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/$label-start.txt" 2>&1 || true
  cat "$OUT/$label-start.txt"
  # The real launcher now starts in the native library. Exercise its Studio button.
  for ((i=0; i<30; i++)); do
    adb logcat -d -s DampyWeb:I > "$app_log" 2>&1 || true
    if grep -q DAMPY_LIBRARY_READY "$app_log" && app_running; then break; fi
    sleep 1
  done
  if ! grep -q DAMPY_LIBRARY_READY "$app_log"; then echo "Library unavailable"; return 1; fi
  adb exec-out screencap -p > "$OUT/$label-library.png"
  adb shell uiautomator dump "/sdcard/dampy-library.xml" >/dev/null
  adb pull "/sdcard/dampy-library.xml" "$OUT/$label-library.xml" >/dev/null
  local point
  point=$(python3 - "$OUT/$label-library.xml" <<'PYTHON'
import re, sys, xml.etree.ElementTree as ET
button = ET.parse(sys.argv[1]).find(".//node[@text='Studio']")
assert button is not None and button.get("clickable")=="true"
x1,y1,x2,y2=map(int,re.findall(r"\d+",button.get("bounds")))
print((x1+x2)//2,(y1+y2)//2)
PYTHON
  ) || return 1
  adb shell input tap $point
  for ((i=0; i<30; i++)); do
    adb logcat -d -s DampyWeb:I > "$app_log" 2>&1 || true
    if grep -q 'DAMPY_EDITOR_READY' "$app_log" && app_running; then
      ready=0
      break
    fi
    sleep 2
  done
  sleep 2
  adb exec-out screencap -p > "$OUT/$label.png" || true
  adb logcat -d > "$full_log" 2>&1 || true
  adb shell dumpsys activity activities > "$OUT/$label-activities.txt" 2>&1 || true
  adb shell uiautomator dump "/sdcard/dampy-$label.xml" > /dev/null 2>&1 || true
  adb pull "/sdcard/dampy-$label.xml" "$OUT/$label-ui.xml" > /dev/null 2>&1 || true
  app_pid="$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' | awk '{print $1}' || true)"
  cur_ss="$(adb shell pidof system_server 2>/dev/null | tr -d '\r' || true)"
  apm="$(adb shell settings get global airplane_mode_on | tr -d '\r')"
  if ! grep -Fxq 'Status: ok' <(tr -d '\r' < "$OUT/$label-start.txt") ||
      ! grep -Fxq 'LaunchState: COLD' <(tr -d '\r' < "$OUT/$label-start.txt") ||
      (( ready != 0 )) || ! app_running || [[ -z "$app_pid" ]] ||
      [[ "$app_pid" == "${LAST_APP_PID:-}" ]] ||
      [[ "$cur_ss" != "$EXPECTED_SYS_SERVER" ]] || [[ "$apm" != "1" ]] ||
      grep -Eq "DAMPY_UNCAUGHT_SCRIPT_ERROR|DAMPY_RENDERER_GONE|SIGTRAP" "$full_log" ||
      awk -v pkg="$PKG" '$0 ~ /FATAL EXCEPTION/ { left=10 } left > 0 { if (index($0,"Process: "pkg",")>0) found=1; left-- } END {exit !found}' "$full_log"; then
    echo "FAIL: $label did not show a stable cold-launched DAMPY editor (pid=$app_pid prev=${LAST_APP_PID:-none} ss=$cur_ss expected_ss=$EXPECTED_SYS_SERVER offline=$apm)."
    return 1
  fi
  LAST_APP_PID="$app_pid"
  echo "PASS: $label cold launch showed the DAMPY editor (pid=$app_pid system_server=$cur_ss offline=$apm)."
}

status=0
EXPECTED_SYS_SERVER=""
LAST_APP_PID=""
check_launch 01-home || status=1
check_launch 02-reopen || status=1
if [[ "${UPGRADE_MODE:-0}" != "1" ]]; then
  check_launch 03-relaunch-2 || status=1
  check_launch 04-relaunch-3 || status=1
  if (( status == 0 )); then
    echo "PASS: Clean install initial launch plus three cold relaunches verified (system_server=$EXPECTED_SYS_SERVER)."
  fi
fi
exit "$status"
