# S13 报表单页镜像：构建 Vite 产物并以 vite preview 常驻。
# 独立镜像的原因：报表是纯前端包，不进九服务共享的 server 镜像（poppler 等依赖白带）。
FROM node:22-bookworm-slim
RUN corepack enable
WORKDIR /repo

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
# pnpm 解析根工作区补丁时也需要补丁文件，即使报表不依赖移动端。
COPY patches patches
COPY apps/report apps/report

RUN pnpm install --no-frozen-lockfile --filter "@learna/report"

WORKDIR /repo/apps/report
RUN pnpm build

# 用 preview 而非静态托管的原因：内部令牌注入与路径改写都在 vite 代理层（vite.config.ts），
# 产物本身不含凭据；INTERNAL_TOKEN/MATERIAL_URL 等由 compose 注入。
CMD ["pnpm", "preview"]
