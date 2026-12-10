#!/usr/bin/env bash
# S23 影子基线专用隔离栈：只用于合成题；不复用日常栈或全 fake 门禁栈。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_ID="${1:-}"
MODE="${2:-}"
if [[ ! "$RUN_ID" =~ ^[a-z0-9-]{1,30}$ ]] || [[ "$MODE" != dry && "$MODE" != real ]]; then
  echo '用法：bash scripts/s23-shadow-stack.sh 唯一批次编号 dry|real' >&2
  exit 1
fi
DB_CONTAINER="learna-s23-shadow-$RUN_ID"
VHOST="learna-s23-shadow-$RUN_ID"
WORK_DIR="/tmp/learna-s23-shadow/$RUN_ID"
DB_PORT=5434
PORTS="3300 3301 3302 3303 3304 3305 3306 3307 3308 3309 3399"
SERVICES="gateway account task grading mistake review insight tutor notify material"

if [[ -e "$WORK_DIR" ]] || docker inspect "$DB_CONTAINER" >/dev/null 2>&1; then
  echo '[shadow] 批次目录或数据库已存在，拒绝重用；避免覆盖或重复调用' >&2
  exit 1
fi
for port in $PORTS "$DB_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo "[shadow] 端口 $port 已占用，拒绝启动" >&2
    exit 1
  fi
done
if ! docker exec learna-rabbitmq-1 rabbitmqctl status >/dev/null 2>&1; then
  echo '[shadow] RabbitMQ 不可用，拒绝启动' >&2
  exit 1
fi
mkdir -p "$WORK_DIR/logs" "$WORK_DIR/storage"
export S23_SHADOW_RUN_ID="$RUN_ID" S23_SHADOW_MODE="$MODE" S23_SHADOW_WORK_DIR="$WORK_DIR"
export LOG_FORMAT=json

docker run -d --name "$DB_CONTAINER" \
  -e POSTGRES_USER=learna -e POSTGRES_PASSWORD=learna -e POSTGRES_DB=learna \
  -v "$ROOT/infra/postgres":/docker-entrypoint-initdb.d:ro \
  -p "127.0.0.1:$DB_PORT:5432" pgvector/pgvector:pg17 >/dev/null
ready=0
for _ in $(seq 1 60); do
  if docker exec "$DB_CONTAINER" psql -U learna -d learna -tAc 'SELECT 1' >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != 1 ]]; then
  echo "[shadow] 隔离数据库未就绪：$DB_CONTAINER" >&2
  exit 1
fi
docker exec learna-rabbitmq-1 rabbitmqctl add_vhost "$VHOST" >/dev/null
docker exec learna-rabbitmq-1 rabbitmqctl set_permissions -p "$VHOST" guest '.*' '.*' '.*' >/dev/null

export GATEWAY_PORT=3300 GATEWAY_URL='http://localhost:3300' GATEWAY_PUBLIC_URL='http://localhost:3300' GATEWAY_METRICS_PORT=3399
export ACCOUNT_PORT=3301 ACCOUNT_URL='http://localhost:3301' ACCOUNT_INTERNAL_URL='http://localhost:3301'
export TASK_PORT=3302 TASK_URL='http://localhost:3302' TASK_INTERNAL_URL='http://localhost:3302'
export GRADING_PORT=3303 GRADING_URL='http://localhost:3303' GRADING_INTERNAL_URL='http://localhost:3303'
export MISTAKE_PORT=3304 MISTAKE_URL='http://localhost:3304' MISTAKE_INTERNAL_URL='http://localhost:3304'
export MATERIAL_PORT=3305 MATERIAL_URL='http://localhost:3305' MATERIAL_INTERNAL_URL='http://localhost:3305'
export REVIEW_PORT=3306 REVIEW_URL='http://localhost:3306' REVIEW_INTERNAL_URL='http://localhost:3306'
export INSIGHT_PORT=3307 INSIGHT_URL='http://localhost:3307' INSIGHT_INTERNAL_URL='http://localhost:3307'
export TUTOR_PORT=3308 TUTOR_URL='http://localhost:3308'
export NOTIFY_PORT=3309 NOTIFY_URL='http://localhost:3309'
export RABBITMQ_URL="amqp://localhost:5672/$VHOST"

for name in ACCOUNT TASK GRADING MISTAKE REVIEW INSIGHT TUTOR NOTIFY MATERIAL; do
  var="${name}_DATABASE_URL"
  raw="$(grep -E "^${var}=" "$ROOT/.env" | head -1 | cut -d= -f2- || true)"
  isolated="${raw//localhost:5432/localhost:$DB_PORT}"
  if [[ -z "$raw" || "$isolated" == "$raw" || "$isolated" != *@localhost:$DB_PORT* ]]; then
    echo "[shadow] $var 不是可安全改写的 localhost:5432 地址，拒绝连接" >&2
    exit 1
  fi
  export "$var=$isolated"
done
for name in GRADING MISTAKE TUTOR MATERIAL; do
  lower="$(echo "$name" | tr '[:upper:]' '[:lower:]')"
  export "${name}_STORAGE_DIR=$WORK_DIR/storage/$lower"
done
export GRADING_STORAGE_PROVIDER=local GRADING_OSS_READ_ENABLED=false
export NOTIFY_FAKE_PUSH_DIR="$WORK_DIR/storage/notify"
export ERROR_TRACKING_URL='' ERROR_TRACKING_KEY='' ERROR_TRACKING_ENV='s23-shadow'
export REVIEW_GENERATOR=fake REVIEW_JUDGE=fake MISTAKE_CLASSIFIER=fake ASR_PROVIDER=fake GRADING_PROVIDER=fake
export EMBEDDING_PROVIDER=exact EXTRACTION_PROVIDER=fake
export REVIEW_SCHEDULER_ENABLED=false INSIGHT_SCHEDULER_ENABLED=false
export MISTAKE_WORKER_DISABLED=0 GRADING_WORKER_ENABLED=true
export TUTOR_GENERAL_ANIMATION=pieces,wedges TUTOR_FREE_PAGE_ANIMATION=shadow
export TUTOR_FREE_PAGE_ALLOWLIST='' TUTOR_FREE_PAGE_FAKE_FAIL=''
export TUTOR_CLASSIFIER_MODEL=deepseek-v4-1-flash-261017 TUTOR_GENERATOR_MODEL=deepseek-v4-1-flash-261017
export TUTOR_ANIMATION_MODEL=deepseek-v4-1-flash-261017 TUTOR_GENERAL_MODEL=deepseek-v4-1-flash-261017
if [[ "$MODE" == real ]]; then
  export TUTOR_PIPELINE=llm TUTOR_ANIMATION_PROVIDER=llm TUTOR_FREE_PAGE_MODEL=deepseek-v4-1-flash-261017
else
  export TUTOR_PIPELINE=fake TUTOR_ANIMATION_PROVIDER=fake TUTOR_FREE_PAGE_MODEL=''
  export TUTOR_GENERAL_MODEL=''
fi

cd "$ROOT"
for service in account task grading mistake review insight tutor notify material; do
  pnpm --filter "@server/$service" exec prisma migrate deploy >"$WORK_DIR/logs/migrate-$service.log" 2>&1
done
pids=''
cleanup() {
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  # Nest 服务关停若被未完成的连接拖住，只对本次启动的 PID 有限等待，不能让已完成的批次卡死。
  for _ in $(seq 1 15); do
    alive=0
    for pid in $pids; do
      if kill -0 "$pid" 2>/dev/null; then alive=1; fi
    done
    if [[ "$alive" == 0 ]]; then break; fi
    sleep 1
  done
  for pid in $pids; do kill -KILL "$pid" 2>/dev/null || true; done
  for pid in $pids; do wait "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT
for service in $SERVICES; do
  node "$ROOT/server/apps/$service/dist/main.js" >"$WORK_DIR/logs/$service.log" 2>&1 &
  pids="$pids $!"
done

deadline=$((SECONDS + 240))
for port in 3300 3301 3302 3303 3304 3305 3306 3307 3308 3309; do
  while ! curl -sf --max-time 2 "http://127.0.0.1:$port/healthz" >/dev/null; do
    if [[ "$SECONDS" -ge "$deadline" ]]; then
      echo "[shadow] 端口 $port 未就绪，查看 $WORK_DIR/logs" >&2
      exit 1
    fi
    sleep 1
  done
done
printf '[shadow] 隔离栈就绪；模式=%s，证据=%s\n' "$MODE" "$WORK_DIR"
cd "$ROOT/server/apps/tutor"
node scripts/s23-shadow-baseline-run.mjs
printf '[shadow] 批次结束；数据库 %s 和存储保留供复核，不会自动删除\n' "$DB_CONTAINER"
