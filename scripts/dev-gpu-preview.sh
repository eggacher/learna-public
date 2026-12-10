#!/usr/bin/env bash
# 启动独立 SSH 隧道并向日常栈注入 GPU 预览配置；退出时只关闭本脚本创建的隧道。
set -euo pipefail

project_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
target="${GPU_PREVIEW_SSH_TARGET:-deploy@192.0.2.10}"
port="${GPU_PREVIEW_TUNNEL_PORT:-31888}"
profile="${1:-fake}"
if [[ ! "$port" =~ ^[0-9]+$ ]] || (( port < 1 || port > 65535 )); then
  printf 'GPU 隧道端口无效\n' >&2
  exit 1
fi
if [[ "$profile" != 'fake' && "$profile" != 'llm' ]]; then
  printf '用法：pnpm dev:gpu-preview [fake|llm]\n' >&2
  exit 1
fi
if lsof -nP -iTCP:"$port" -sTCP:LISTEN -t >/dev/null 2>&1; then
  printf '本机端口 %s 已被占用，请设置 GPU_PREVIEW_TUNNEL_PORT\n' "$port" >&2
  exit 1
fi

# 令牌只进入本进程及子进程的环境，不写入脚本或仓库文件。
service_token="$(ssh -o BatchMode=yes -o ConnectTimeout=8 "$target" \
  "sed -n 's/^DOC_SERVICE_TOKEN=//p' /home/deploy/learna-doc-preprocess/.env")"
if [[ -z "$service_token" ]]; then
  printf '无法读取 GPU 预览服务凭据\n' >&2
  exit 1
fi
ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 \
  -L "127.0.0.1:${port}:127.0.0.1:31888" "$target" &
tunnel_pid=$!
cleanup() {
  kill "$tunnel_pid" 2>/dev/null || true
  wait "$tunnel_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ready=0
for attempt in {1..30}; do
  if ! kill -0 "$tunnel_pid" 2>/dev/null; then
    break
  fi
  if curl -fsS --max-time 2 "http://127.0.0.1:${port}/health/ready" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" != 1 ]]; then
  printf 'GPU 预览隧道或服务未就绪\n' >&2
  exit 1
fi
export GRADING_GPU_PREVIEW_URL="http://127.0.0.1:${port}"
export GRADING_GPU_PREVIEW_TOKEN="$service_token"
cd "$project_directory"
if [[ "$profile" == 'llm' ]]; then
  pnpm dev:llm
else
  pnpm dev
fi
