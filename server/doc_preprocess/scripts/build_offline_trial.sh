#!/usr/bin/env bash
# 显式打包离线依赖与源码，兼容不识别 Dockerfile 专用 ignore 文件的旧版构建器。
set -euo pipefail

project_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ ! -d "${project_directory}/wheelhouse" ]]; then
  printf '缺少 wheelhouse 依赖目录\n' >&2
  exit 1
fi

# 只传入构建需要的文件，避免 .env 和模型权重进入 Docker 上下文。
tar -C "${project_directory}" --exclude='__pycache__' --exclude='*.pyc' \
  -cf - Dockerfile.offline-trial requirements-runtime.txt app wheelhouse |
  docker build -f Dockerfile.offline-trial -t learna-doc-preprocess:offline-trial -
