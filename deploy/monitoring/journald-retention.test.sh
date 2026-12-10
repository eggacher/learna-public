#!/usr/bin/env bash
# 在一次性 Linux 环境（需 systemd 与 Docker，可用 sudo）验证容器日志改走 journald 后的三件事：
#   1. docker logs 与 journalctl 都能按容器读到原样的 JSON 行；
#   2. 超过保留期的条目会被清理，并量出「有后台日志」与「容器没有新输出」两种情况各要多久；
#   3. 短时间大量输出会不会被 journald 限流丢弃。
# 用缩短的时间单位验证机制；运行会临时修改本机 journald 配置，不要在生产主机上运行。
set -euo pipefail

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
fi
IMAGE="${IMAGE:-alpine:3.20}"
MAX_FILE_SECONDS="${MAX_FILE_SECONDS:-30}"
MAX_RETENTION_SECONDS="${MAX_RETENTION_SECONDS:-90}"
MAX_FILE_SEC="${MAX_FILE_SECONDS}s"
MAX_RETENTION_SEC="${MAX_RETENTION_SECONDS}s"
RATE_LINES="${RATE_LINES:-12000}"
DROPIN="/etc/systemd/journald.conf.d/99-retention-probe.conf"
WAITED=0

cleanup() {
  docker rm -f retention-probe tick-probe quiet-probe rate-probe >/dev/null 2>&1 || true
  $SUDO rm -f "$DROPIN"
  $SUDO systemctl restart systemd-journald >/dev/null 2>&1 || true
}
trap cleanup EXIT

say() {
  echo "PROBE|$*"
}

# 某容器写进 journal 且仍含某标记的行数。
count_marker() {
  $SUDO journalctl "CONTAINER_NAME=$1" -o cat --no-pager 2>/dev/null | grep -c "$2" || true
}

journal_files() {
  find /var/log/journal -name '*.journal*' -printf '%f ' 2>/dev/null
}

start_probe_container() {
  docker run -d --name "$1" --log-driver journald --log-opt 'tag=learna-{{.Name}}' "$IMAGE" sh -c "$2" >/dev/null
}

# 每 15 秒看一次，最多等 $3 秒；结果写入 WAITED，消失返回 0，超时返回 1。
wait_until_gone() {
  local container="$1" marker="$2" limit="$3" start remaining
  start=$(date +%s)
  while :; do
    remaining=$(count_marker "$container" "$marker")
    WAITED=$(( $(date +%s) - start ))
    say "  t+${WAITED}s 残留 ${remaining} 条；journal 文件: $(journal_files)"
    if [ "$remaining" -eq 0 ]; then
      return 0
    fi
    if [ "$WAITED" -ge "$limit" ]; then
      return 1
    fi
    sleep 15
  done
}

# 1) 临时 drop-in：持久化 + 短保留，只存在于本一次性环境。
$SUDO mkdir -p /etc/systemd/journald.conf.d /var/log/journal
$SUDO systemd-tmpfiles --create --prefix /var/log/journal >/dev/null 2>&1 || true
printf '[Journal]\nStorage=persistent\nMaxFileSec=%s\nMaxRetentionSec=%s\n' "$MAX_FILE_SEC" "$MAX_RETENTION_SEC" | $SUDO tee "$DROPIN" >/dev/null
$SUDO systemctl restart systemd-journald
sleep 3
say "环境: $(systemctl --version | head -1)；docker $(docker version --format '{{.Server.Version}}')"
say "journald 生效配置: $($SUDO systemd-analyze cat-config systemd/journald.conf | grep -vE '^\s*(#|$)' | tr '\n' ' ')"

# 2) 可读性：一行 JSON 经 journald 后，docker logs 与 journalctl 读到的内容一致。
start_probe_container retention-probe 'echo "{\"level\":30,\"msg\":\"first_marker\"}"; sleep 1200'
sleep 3
say "docker logs 读到 JSON 行: $(docker logs retention-probe 2>&1 | grep -c 'first_marker')"
say "journalctl 按容器名读到原样 JSON: $($SUDO journalctl CONTAINER_NAME=retention-probe -o cat --no-pager | grep -c '^{"level":30,"msg":"first_marker"}$')"
say "journalctl 按标签读到: $($SUDO journalctl -t learna-retention-probe -o cat --no-pager | grep -c 'first_marker')"

# 3a) 有后台容器日志时（每 5 秒一行），超过保留期后多久被清理。
start_probe_container tick-probe 'while true; do echo tick; sleep 5; done'
if wait_until_gone retention-probe first_marker 300; then
  say "有后台日志：first_marker 在 ${WAITED}s 后被清理（MaxRetentionSec=$MAX_RETENTION_SEC，MaxFileSec=$MAX_FILE_SEC）"
else
  say "有后台日志：${WAITED}s 内未被自动清理"
fi

# 3b) 没有任何容器再输出时，是否自动清理；不清理的话，「轮转 → 等一个保留期 → 再轮转 → 清理」是否有效。
docker rm -f tick-probe >/dev/null
start_probe_container quiet-probe 'echo "{\"level\":30,\"msg\":\"quiet_marker\"}"; sleep 1200'
if wait_until_gone quiet-probe quiet_marker 210; then
  say "没有容器输出：quiet_marker 在 ${WAITED}s 后被自动清理"
else
  say "没有容器输出：${WAITED}s 内未被自动清理"
  $SUDO journalctl --rotate >/dev/null
  sleep "$((MAX_RETENTION_SECONDS + 15))"
  $SUDO journalctl --rotate >/dev/null
  $SUDO journalctl "--vacuum-time=$MAX_RETENTION_SEC" >/dev/null 2>&1
  say "没有容器输出：手动轮转 + 等待一个保留期 + 再轮转 + 清理 后残留 $(count_marker quiet-probe quiet_marker) 条"
fi

# 4) 限流：短时间输出大量行，比较输出数与 journal 实收数。
start_probe_container rate-probe "i=0; while [ \$i -lt $RATE_LINES ]; do echo \"RATE-\$i\"; i=\$((i+1)); done"
sleep 8
say "限流探测：输出 $RATE_LINES 行，journal 实收 $(count_marker rate-probe 'RATE-') 行，docker logs 读到 $(docker logs rate-probe 2>&1 | grep -c '^RATE-' || true) 行"
say "journald 限流提示: $($SUDO journalctl -u systemd-journald --since '-3min' --no-pager 2>/dev/null | grep -ci 'suppressed' || true) 条"
