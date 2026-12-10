#!/usr/bin/env bash
# 把当前仓库的工作快照发布到开源仓库（单提交起步、之后线性追加）。
#
# 开源仓库不继承本仓库的历史：它从「一个初始提交」开始，之后每次发布只追加
# 一个快照提交。做法是在 PUBLISH_DIR（开源仓库的独立 clone）里把内容整体换成
# 当前 dev 的树，再提交推送——本仓库的工作区、历史、分支一概不动。
#
# 发布前有三道闸：
#   1. 排除：公开仓库不带 EXCLUDED_PATHS 列出的内容（docs/、.superpowers/ 与三条
#      门禁/发布工作流）。公开仓库不跑门禁，只保留密钥扫描。
#   2. 脱敏：按 $HOME/.config/learna-open-source/redact.txt 的 `原文==>替换`
#      逐行替换。脱敏清单属于私密信息，不能进仓库，所以放在家目录。
#   3. 密钥扫描：gitleaks 扫替换后的快照，命中任何一条就中止，不推送。
#
# 排除清单只管这一次发布的树，管不到已经发布的历史。清单以后再扩大时（比如又有一类
# 内容不公开了），旧的快照提交里仍有那些内容：要清空公开仓库的历史后重新发布，
# 只追加一个新快照不够。
#
# 用法：
#   bash scripts/publish-open-source.sh --dry-run   # 只生成并检查，不提交
#   bash scripts/publish-open-source.sh             # 提交并推送
#
# 环境变量：
#   PUBLISH_DIR     开源仓库 clone 的本地目录，默认 $HOME/learna-public
#   PUBLISH_SOURCE  取哪条分支的快照，默认 dev
#   PUBLISH_REMOTE  开源仓库的远端名，默认 origin
#   PUBLISH_BRANCH  开源仓库的目标分支，默认 main
#   PUBLISH_AUTHOR_NAME / PUBLISH_AUTHOR_EMAIL
#                   快照提交的作者与提交者，默认 GitHub 的 noreply 身份
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PUBLISH_DIR="${PUBLISH_DIR:-$HOME/learna-public}"
PUBLISH_SOURCE="${PUBLISH_SOURCE:-dev}"
PUBLISH_REMOTE="${PUBLISH_REMOTE:-origin}"
PUBLISH_BRANCH="${PUBLISH_BRANCH:-main}"
REDACT_FILE="${REDACT_FILE:-$HOME/.config/learna-open-source/redact.txt}"
# 提交作者不沿用本机 git 的全局身份：那会把个人邮箱和日常账号名写进公开仓库的
# 每一个提交。noreply 地址能被 GitHub 认到账号名下，又不暴露邮箱。
PUBLISH_AUTHOR_NAME="${PUBLISH_AUTHOR_NAME:-eggacher}"
PUBLISH_AUTHOR_EMAIL="${PUBLISH_AUTHOR_EMAIL:-3929736+eggacher@users.noreply.github.com}"

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

require_tool() {
  if ! command -v "${1}" >/dev/null 2>&1; then
    echo "ERROR: 缺 ${1}（brew install ${1}）" >&2
    exit 1
  fi
}

require_tool git
require_tool rsync
require_tool gitleaks
require_tool perl

if [ ! -d "$PUBLISH_DIR/.git" ]; then
  echo "ERROR: ${PUBLISH_DIR} 不是开源仓库的 clone，先执行：" >&2
  echo "  git clone <开源仓库地址> \"${PUBLISH_DIR}\"" >&2
  exit 1
fi

# rsync --delete 的目标必须是独立 clone：指到源仓库会清空工作区里未跟踪的东西，
# .env、.data 和签名密钥都在其中，所以先确认两者不是同一个仓库。
if [ "$(git -C "$PUBLISH_DIR" rev-parse --show-toplevel)" = "$(git rev-parse --show-toplevel)" ]; then
  echo "ERROR: PUBLISH_DIR 指向源仓库本身，同步会清空工作区" >&2
  exit 1
fi

# 公开仓库不带的内容（2026-12-10 拍板）：
#   docs/            产品设计、调研、切片卡与原型。里面有真实的使用痕迹（某个孩子哪些
#                    知识点不会、什么时候收录的）和产线细节；改名去不掉画像，只能整体不公开。
#   .superpowers/    原型草稿，同属过程文档。
#   三条工作流       main-gate、prod-backfill、ci 都是门禁与产线发布，依赖 self-hosted runner
#                    和未公开的资料；留在公开仓库只会在每次 push 后永远排队。
#                    secret-scan.yml 不是门禁，保留。
# 代价：tutor 有 4 个测试和 7 个离线脚本读 docs/research 下的题集与样片，在公开仓库里会失败。
# 公开仓库不跑门禁（pnpm test / pnpm smoke），这是已知并接受的。
# 清单里的路径在快照里不存在时直接报错：路径改名后，过期的清单会把本该排除的新文件悄悄放出去。
EXCLUDED_PATHS=(
  'docs'
  '.superpowers'
  '.github/workflows/ci.yml'
  '.github/workflows/prod-gate.yml'
  '.github/workflows/prod-backfill.yml'
)

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "[1/6] 导出 ${PUBLISH_SOURCE} 的快照"
git archive "$PUBLISH_SOURCE" | tar -x -C "$WORK"

echo "[2/6] 移除不公开的内容"
for path in "${EXCLUDED_PATHS[@]}"; do
  if [ ! -e "$WORK/$path" ]; then
    echo "ERROR: 要排除的 ${path} 在快照里不存在，排除清单已过期，先核对再发布" >&2
    exit 1
  fi
  rm -rf "$WORK/$path"
done

# 仓库里的 Markdown 一旦链回被排除的路径，读者点开就是 404；本地预览时那些文件还在，发现不了。
# docs 前面限定非路径字符，避免误伤 reactnative.dev/docs/ 这类外部链接；但 ./ 与 ../ 开头的
# 相对路径要单独放进来——第一版漏了它们，子目录 README 里的 ../../docs/ 链接就这么溜了出去。
# AGENTS.md 是否公开还没定，暂不检查。
dangling="$(
  cd "$WORK" && find . -name '*.md' -not -path './.git/*' -not -name 'AGENTS.md' -print0 \
    | xargs -0 grep -nE "(^|[^A-Za-z0-9_./-])docs/|(\.\.?/)docs/|\.superpowers/" || true
)"
if [ -n "$dangling" ]; then
  echo "ERROR: 仓库里的 Markdown 仍然引用不公开的路径：" >&2
  printf '%s\n' "$dangling" >&2
  exit 1
fi
echo "  已移除 ${#EXCLUDED_PATHS[@]} 项；除 AGENTS.md 外，Markdown 没有指向它们的引用"

echo "[3/6] 脱敏"
if [ -f "$REDACT_FILE" ]; then
  # 逐条替换。只处理含命中的文本文件：二进制（图片、字体）一旦被改写就会损坏。
  replaced=0
  while IFS= read -r line; do
    case "$line" in
      ''|'#'*) continue ;;
    esac
    case "$line" in
      *'==>'*) ;;
      *)
        echo "ERROR: ${REDACT_FILE} 的行格式应为「原文==>替换」，实际是：${line}" >&2
        exit 1
        ;;
    esac
    from="${line%%==>*}"
    to="${line#*==>}"
    if [ -z "$from" ]; then
      echo "ERROR: ${REDACT_FILE} 里有空的原文字段" >&2
      exit 1
    fi
    files="$(grep -rIl --exclude-dir=.git -F -- "$from" "$WORK" 2>/dev/null || true)"
    if [ -z "$files" ]; then
      continue
    fi
    printf '%s\n' "$files" | while IFS= read -r file; do
      FROM="$from" TO="$to" perl -i -pe 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$file"
    done
    replaced=$((replaced + 1))
  done < "$REDACT_FILE"
  echo "  生效条目 ${replaced} 条"
else
  echo "  警告：没有 ${REDACT_FILE}，本次不做脱敏"
fi

echo "[4/6] 密钥扫描"
REPORT="$(mktemp -t gitleaks)".json
if ! gitleaks dir "$WORK" --report-format json --report-path "$REPORT" --no-banner >/dev/null 2>&1; then
  echo "ERROR: 快照里发现疑似密钥，已中止，未推送。报告：${REPORT}" >&2
  gitleaks dir "$WORK" --report-format json --report-path /dev/null --no-banner >&2 || true
  exit 1
fi
echo "  未发现疑似密钥（报告：${REPORT}）"

echo "[5/6] 同步到 ${PUBLISH_DIR}"
# --delete 让开源仓库与快照完全一致（源仓库删掉的文件也要消失）；.git 必须保留。
rsync -a --delete --exclude '.git/' "$WORK"/ "$PUBLISH_DIR"/

cd "$PUBLISH_DIR"
git add -A
if git diff --cached --quiet; then
  echo "  与上次发布内容一致，无需提交"
  exit 0
fi

echo "  变更概览："
git diff --cached --stat | tail -5

if [ "$DRY_RUN" = "1" ]; then
  echo "[6/6] --dry-run：已生成变更但未提交、未推送"
  echo "  开源仓库目录保持改动状态供你检查：cd \"${PUBLISH_DIR}\" && git diff --cached"
  exit 0
fi

echo "[6/6] 提交并推送"
commit_message="chore: 同步快照 $(date +%F)"
# 首次发布在空仓库上就是初始提交，之后每次都是线性追加，不需要 force。
GIT_AUTHOR_NAME="$PUBLISH_AUTHOR_NAME" GIT_AUTHOR_EMAIL="$PUBLISH_AUTHOR_EMAIL" \
  GIT_COMMITTER_NAME="$PUBLISH_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$PUBLISH_AUTHOR_EMAIL" \
  git commit -q -m "$commit_message"
git push "$PUBLISH_REMOTE" "HEAD:$PUBLISH_BRANCH"
echo "  已推送到 ${PUBLISH_REMOTE}/${PUBLISH_BRANCH}：${commit_message}"
echo "  提交作者：$(git log -1 --format='%an <%ae>')"
