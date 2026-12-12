# 所有服务共用一个镜像构建：装一次依赖，按 SERVICE 构建对应包（pnpm --filter X... 会先构建其 workspace 依赖）
FROM node:22-bookworm-slim
# S13 教辅解析：pdftotext/pdftoppm/pdfinfo（poppler-utils）；sharp 的运行时依赖已含在系统库内
# S23 自由页道：chromium 供 playwright-core 做出卡前翻幕冒烟（拍板 #4；只探 DOM 不截图，中文字体无需另装）
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils chromium && rm -rf /var/lib/apt/lists/*

# 构建期下载源：默认官方源；产线服务器访问 npm/prisma CDN 慢时，由 compose build args 传入国内镜像。
ARG NPM_REGISTRY=https://registry.npmjs.org
ARG COREPACK_NPM_REGISTRY=https://registry.npmjs.org
ARG PRISMA_ENGINES_MIRROR=https://binaries.prisma.sh
ENV COREPACK_NPM_REGISTRY=${COREPACK_NPM_REGISTRY}
ENV PRISMA_ENGINES_MIRROR=${PRISMA_ENGINES_MIRROR}
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
# pnpm 会读取工作区声明的补丁，即使当前镜像不安装移动端。
COPY patches patches
COPY packages/contracts packages/contracts
COPY server server

RUN echo "registry=${NPM_REGISTRY}" > /root/.npmrc && pnpm install --no-frozen-lockfile --filter "@server/**" --filter "@learna/**"

ARG SERVICE
ENV NODE_ENV=production
RUN pnpm --filter "@server/${SERVICE}"... build

WORKDIR /repo/server/apps/${SERVICE}
# 有 prisma 目录的服务启动前先应用自己的迁移（每服务独立迁移，D2）
CMD ["sh", "-c", "if [ -f prisma/schema.prisma ]; then pnpm exec prisma migrate deploy; fi && node dist/main.js"]
