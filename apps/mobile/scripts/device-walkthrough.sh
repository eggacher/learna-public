#!/usr/bin/env bash
# 真机逐页走查（S24 尾巴）：按页序点击 OPPO 平板（OPD2417 横屏 1920×1200）并截图。
# 前置：设备已 `adb reverse tcp:8081 tcp:8081`、`tcp:3000 tcp:3000`，Metro 与日常栈在跑，
#       且 App 已在**已登录**状态（凭据不进仓库，需人工在平板上登录一次）。
# 用法：bash scripts/device-walkthrough.sh [输出目录]
set -euo pipefail

OUT_DIR="${1:-/tmp/learna-device-walkthrough}"
SERIAL="${ADB_SERIAL:-}"
ADB=(adb)
[ -n "$SERIAL" ] && ADB=(adb -s "$SERIAL")

mkdir -p "$OUT_DIR"
shot() { "${ADB[@]}" exec-out screencap -p > "$OUT_DIR/$1.png"; echo "  → $OUT_DIR/$1.png"; }
tap() { "${ADB[@]}" shell input tap "$1" "$2"; sleep "${3:-3}"; }

echo "[walkthrough] 反向隧道（设备重连后 reverse 会丢，走查前先补齐）"
"${ADB[@]}" reverse tcp:8081 tcp:8081 >/dev/null
"${ADB[@]}" reverse tcp:3000 tcp:3000 >/dev/null

echo "[walkthrough] 横屏 + 复位到今日"
"${ADB[@]}" shell settings put system accelerometer_rotation 0
"${ADB[@]}" shell settings put system user_rotation 1
"${ADB[@]}" shell am force-stop com.shixizhi
"${ADB[@]}" shell monkey -p com.shixizhi -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 25

# 左导航：今日/解惑/错题本/学情/我的（横向 1920 宽，导航条中心 x≈77）
shot 01-today
# 看板上是否有「登录」字样就说明会话失效：这时停下，让用户前台登录
if "${ADB[@]}" shell uiautomator dump /sdcard/window.xml >/dev/null 2>&1 \
   && "${ADB[@]}" shell cat /sdcard/window.xml 2>/dev/null | grep -q '欢迎回来'; then
  echo "[walkthrough] 停在登录页：请先在平板上登录测试账号后重跑" >&2
  exit 2
fi

tap 77 390 4; shot 02-chat
tap 77 530 4; shot 03-mistakes
tap 77 645 6; shot 04-insights
tap 77 745 4; shot 05-profile
tap 77 260 4; shot 06-today-again

echo "[walkthrough] 完成：$OUT_DIR"
