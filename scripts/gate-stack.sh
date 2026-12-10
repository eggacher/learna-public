#!/usr/bin/env bash
# GATE_PLACEHOLDER_HEADER
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR=/tmp/learna-gate
DB_CONTAINER=learna-gate-db
VHOST=learna-gate
GATE_DB_PORT=5433

# PORT_PLACEHOLDER
GATE_PORTS="3100 3101 3102 3103 3104 3105 3106 3107 3108 3109"
SERVICES="gateway account task grading mistake review insight tutor notify material"

mkdir -p "$LOG_DIR"
# 上次启动失败留下的就绪标记不能用于本次进程。
rm -f "$LOG_DIR"/ready-*

# ---------- 0. PREFLIGHT ----------
# 业务代码统一走结构化日志；生成代码不属于手写迁移范围。
if grep -R -n -E --include='*.ts' --exclude-dir=generated 'console\.(log|error|warn|info)[[:space:]]*\(' "$ROOT"/server/apps/*/src "$ROOT"/server/libs/*/src; then
  echo '[gate] ERROR: backend source contains console logging' >&2
  exit 1
fi
for port in $GATE_PORTS 3199; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo "[gate] ERROR: port $port is occupied; clean leftover gate processes first." >&2
    lsof -nP -iTCP:"$port" -sTCP:LISTEN >&2
    exit 1
  fi
done

# ---------- 1. GATE_DB ----------
if ! docker inspect "$DB_CONTAINER" >/dev/null 2>&1; then
  echo "[gate] init gate DB container $DB_CONTAINER (port $GATE_DB_PORT)"
  docker run -d --name "$DB_CONTAINER" \
    -e POSTGRES_USER=learna -e POSTGRES_PASSWORD=learna -e POSTGRES_DB=learna \
    -v "$ROOT/infra/postgres":/docker-entrypoint-initdb.d:ro \
    -p "127.0.0.1:$GATE_DB_PORT:5432" pgvector/pgvector:pg17 >/dev/null
else
  docker start "$DB_CONTAINER" >/dev/null
fi
db_ready=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60; do
  # 用真实 SQL 探测而非 pg_isready：首次 initdb 后 postgres 会重启一次，socket 级检查可能撞上重启窗口误判
  if docker exec "$DB_CONTAINER" psql -U learna -d learna -tAc "SELECT 1" >/dev/null 2>&1; then db_ready=1; break; fi
  sleep 2
done
[ "$db_ready" -eq 1 ] || { echo "[gate] ERROR: gate DB not ready" >&2; exit 1; }

# ---------- 2. GATE_MQ_VHOST ----------
docker exec learna-rabbitmq-1 rabbitmqctl add_vhost "$VHOST" >/dev/null 2>&1 || true
docker exec learna-rabbitmq-1 rabbitmqctl set_permissions -p "$VHOST" guest ".*" ".*" ".*" >/dev/null

# ---------- 3. 导出环境 ----------
# 注意：不整体 source .env！vitest 单测假设干净环境（服务配置靠服务自身的 loadEnv 读 .env），
# 泄漏 VISION_* 等真实配置会改变进程内单测的行为。逐变量精取需要的项。

# URL/端口：全部指向门禁栈

declare -x GATEWAY_PORT=3100 GATEWAY_URL="http://localhost:3100" GATEWAY_METRICS_PORT=3199
declare -x ACCOUNT_PORT=3101 ACCOUNT_URL="http://localhost:3101"
declare -x TASK_PORT=3102 TASK_URL="http://localhost:3102"
declare -x GRADING_PORT=3103 GRADING_URL="http://localhost:3103"
declare -x GRADING_INTERNAL_URL="http://localhost:3103"
declare -x MISTAKE_PORT=3104 MISTAKE_URL="http://localhost:3104"
declare -x REVIEW_PORT=3106 REVIEW_URL="http://localhost:3106"
declare -x INSIGHT_PORT=3107 INSIGHT_URL="http://localhost:3107"
declare -x TUTOR_PORT=3108 TUTOR_URL="http://localhost:3108"
declare -x NOTIFY_PORT=3109 NOTIFY_URL="http://localhost:3109"
declare -x MATERIAL_PORT=3105 MATERIAL_URL="http://localhost:3105"
declare -x MATERIAL_INTERNAL_URL="http://localhost:3105"
declare -x ACCOUNT_INTERNAL_URL="http://localhost:3101"
declare -x TASK_INTERNAL_URL="http://localhost:3102"
declare -x MISTAKE_INTERNAL_URL="http://localhost:3104"
declare -x REVIEW_INTERNAL_URL="http://localhost:3106"
declare -x INSIGHT_INTERNAL_URL="http://localhost:3107"
declare -x GATEWAY_PUBLIC_URL="http://localhost:3100"
declare -x RABBITMQ_URL="amqp://localhost:5672/$VHOST"

# 内部令牌：测试与网关/服务必须一致；从 .env 精取，缺省同代码内 dev 默认值
# （|| true 必须有：grep 落空时管道退出码非零，set -e 会把赋值语句静默杀掉）
internal_token="$(grep -E '^INTERNAL_TOKEN=' "$ROOT/.env" | head -1 | cut -d= -f2- || true)"
declare -x INTERNAL_TOKEN="${internal_token:-dev-internal-change-me}"

# 数据库指向门禁独享 DB（凭据/库名取自 .env 原值，仅改端口）
# 防呆：改写是字符串替换，只在 .env 指向 localhost:5432 时成立；改写不生效就意味着
# 测试会直连日常/产线真实库（例如产线机上 .env 指向别的主机），必须拒绝启动。
for name in ACCOUNT TASK GRADING MISTAKE REVIEW INSIGHT TUTOR NOTIFY MATERIAL; do
  db_var="${name}_DATABASE_URL"
  # || true：让下面带人话报错的 -z 检查真正可达，而不是被 set -e 抢先哑死
  db_raw="$(grep -E "^${db_var}=" "$ROOT/.env" | head -1 | cut -d= -f2- || true)"
  if [ -z "$db_raw" ]; then
    echo "[gate] ERROR: .env 缺少 $db_var" >&2
    exit 1
  fi
  gate_url="${db_raw//localhost:5432/localhost:$GATE_DB_PORT}"
  if [ "$gate_url" = "$db_raw" ] || [[ "$gate_url" != *@localhost:$GATE_DB_PORT* ]]; then
    db_display="${db_raw##*@}"
    db_display="${db_display%%\?*}"
    echo "[gate] ERROR: $db_var 当前指向 ${db_display}，不是 localhost:5432 形态，无法安全改写到门禁库（localhost:$GATE_DB_PORT）。为避免测试打到真实库，拒绝继续。" >&2
    exit 1
  fi
  declare -x "$db_var=$gate_url"
done

# 存储目录隔离：缺省/非 .data/ 前缀（如产线的 /data/...）一律回退到默认，
# 再统一改写到 .data-gate/，保证门禁栈写入工作区内的隔离目录、不碰产线路径
for name in GRADING MISTAKE TUTOR MATERIAL; do
  dir_var="${name}_STORAGE_DIR"
  dir_raw="$(grep -E "^${dir_var}=" "$ROOT/.env" | head -1 | cut -d= -f2- || true)"
  if [[ "$dir_raw" != .data/* ]]; then
    # macOS 自带 bash 3.2 不支持 ${name,,}：用 tr 转小写保持兼容
    dir_raw=".data/$(echo "$name" | tr '[:upper:]' '[:lower:]')"
  fi
  declare -x "$dir_var=${dir_raw/.data\//.data-gate/}"
done
declare -x NOTIFY_FAKE_PUSH_DIR=".data-gate/notify-push"

# 追踪接收器只允许显式测试模式使用本机端口，绝不能继承日常或生产目标。
declare -x ERROR_TRACKING_URL='' ERROR_TRACKING_KEY='' ERROR_TRACKING_ENV='gate' ERROR_TRACKING_RELEASE=''
if [ "${GATE_ERROR_TRACKING_ENABLED:-0}" = 1 ]; then
  declare -x ERROR_TRACKING_URL='http://127.0.0.1:31891/api/1/envelope/'
  declare -x ERROR_TRACKING_KEY='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  if lsof -nP -iTCP:31891 -sTCP:LISTEN -t >/dev/null 2>&1; then
    echo '[gate] ERROR: isolated error receiver port 31891 is occupied' >&2
    exit 1
  fi
  # 仅专项测试令网关上游不可用，其他门禁使用正常服务地址。
  if [ "${GATE_ERROR_TRACKING_UNAVAILABLE_ACCOUNT:-0}" = 1 ]; then
    if lsof -nP -iTCP:31892 -sTCP:LISTEN -t >/dev/null 2>&1; then
      echo '[gate] ERROR: isolated unavailable-upstream port 31892 is occupied' >&2
      exit 1
    fi
    declare -x ACCOUNT_URL='http://127.0.0.1:31892'
  fi
fi

# PROVIDERS_PLACEHOLDER
declare -x REVIEW_GENERATOR=fake REVIEW_JUDGE=fake MISTAKE_CLASSIFIER=fake
# 存储必须钉死 local：否则根 .env 切到 oss 时门禁 grading 会打真桶（日常栈/门禁栈零共享）
declare -x GRADING_STORAGE_PROVIDER=local GRADING_OSS_READ_ENABLED=false
declare -x TUTOR_PIPELINE=fake TUTOR_ANIMATION_PROVIDER=fake ASR_PROVIDER=fake GRADING_PROVIDER=fake
# 通用道在门禁栈里开着（没给模型名，走受控替身），集成测试才能走到「通用道 → 产物仓 → 出卡」这条链
declare -x TUTOR_GENERAL_ANIMATION=pieces,wedges
# 日常 .env 里的真实模型名会把门禁变成真调用（400/烧钱），这里显式清空，钉死受控替身
declare -x TUTOR_GENERAL_MODEL= TUTOR_ANIMATION_MODEL= TUTOR_FREE_PAGE_MODEL=
# 自由页道（S23）门禁档：allowlist + 名单通配 *（childId 随机不可预知），不设模型走受控替身——
# 兜底梯放弃的题由替身自由页道出卡，出卡链路在门禁里跑得到，全程不联网。
# 替身失败旋钮：题面（抽取后的 topic）含这个关键词的题由替身直接放弃，造「自由页道也做不成」的端到端场景
declare -x TUTOR_FREE_PAGE_ANIMATION=allowlist
declare -x TUTOR_FREE_PAGE_ALLOWLIST='*'
declare -x TUTOR_FREE_PAGE_FAKE_FAIL='韦恩图'
declare -x EMBEDDING_PROVIDER=exact EXTRACTION_PROVIDER=fake
declare -x REVIEW_SCHEDULER_ENABLED=false INSIGHT_SCHEDULER_ENABLED=false
declare -x MISTAKE_WORKER_DISABLED=0 GRADING_WORKER_ENABLED=true

# ---------- 4. MIGRATE ----------
echo "[gate] migrating gate DB (idempotent)"
for service in account task grading mistake review insight tutor notify material; do
  pnpm --filter "@server/$service" exec prisma migrate deploy > "$LOG_DIR/migrate-$service.log" 2>&1 \
    || { echo "[gate] ERROR: $service migrate failed, see $LOG_DIR/migrate-$service.log" >&2; exit 1; }
done

# ---------- 5. START_SERVICES ----------
pids=""
for service in $SERVICES; do
  pnpm --filter "@server/$service" exec nest start > "$LOG_DIR/$service.log" 2>&1 &
  pids="$pids $!"
done

cleanup() {
  for pid in $pids; do kill "$pid" >/dev/null 2>&1 || true; done
  # wait 抑杀掉子进程时 bash 打印的 "Terminated" job control 噪音
  for pid in $pids; do wait "$pid" 2>/dev/null || true; done
  for port in $GATE_PORTS 3199; do
    lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | xargs kill >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# ---------- 6. WAIT_HEALTH ----------
echo "[gate] waiting for $(wc -w <<< "$SERVICES") gate services (first run compiles, up to 7 min)"
deadline=$((SECONDS + 420))
while true; do
  remaining=0
  for port in $GATE_PORTS; do
    [ -f "$LOG_DIR/ready-$port" ] && continue
    if curl -sf --max-time 2 "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then
      echo "[gate]   port $port ready"
      touch "$LOG_DIR/ready-$port"
    else
      remaining=1
    fi
  done
  [ "$remaining" -eq 0 ] && break
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "[gate] ERROR: services not ready in time, logs in $LOG_DIR/" >&2
    exit 1
  fi
  sleep 2
done
rm -f "$LOG_DIR"/ready-*
echo "[gate] all green, running: $*"

# ---------- 7. RUN_COMMAND ----------
set +e
bash -c "$*"
rc=$?
set -e

if [ "$rc" -eq 0 ]; then
  echo "[gate] PASS - gate stack cleaned up (DB container kept for reuse)"
else
  echo "[gate] FAIL (exit $rc), service logs in $LOG_DIR/" >&2
fi
exit "$rc"
