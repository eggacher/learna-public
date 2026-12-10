# learna-public · 时习之

AI 学习应用（9–15 岁）：任务与专注、作业批改、错题复习、学情周报、小书童辅导。

> 本仓库是「时习之」的公开源码，MIT 许可。不提供托管服务，也不接入任何真实学生数据；
> 产品设计、调研与过程文档不在此仓库，模型与存储凭据需要自备。

## 开发环境（S0 骨架）

依赖：Node ≥ 22、pnpm 9、Docker。

```bash
# 1) 安装依赖（只装后端 workspace，不碰 mobile）
pnpm setup
cp .env.example .env

# 2) 起 PostgreSQL（多 schema/多账号）+ RabbitMQ
pnpm dev:infra

# 3) 应用各服务自己的数据库迁移
pnpm migrate

# 4) 起三个服务（gateway:3000 / account:3001 / task:3002）
pnpm dev

# 5) 冒烟链路：注册 → 建档 → 建任务 → MQ → account 消费落表 → 越权 403
pnpm smoke
```

一键容器化全栈：`pnpm up`（构建三服务镜像 + 基础设施）。

> 公开仓库不跑门禁。`pnpm test` 在本仓库跑不通：第一步要读未公开的发布工作流，tutor 有 4 个用例要读未公开的样片。
> `pnpm smoke` 不依赖这些内容，但没有在公开快照上验证过。

## 移动端（apps/mobile）

```bash
pnpm --filter shixizhi-mobile start   # 或在 apps/mobile 里 pnpm start
```

- **Web 开发/e2e**：默认网关 `http://localhost:3000`，无需额外配置。
- **模拟器/真机**：`localhost` 不通，需指定本机局域网 IP：
  `EXPO_PUBLIC_API_BASE_URL=http://192.168.x.x:3000 npx expo start`
- **e2e（真实后端）**：先起后端栈（上面第 2–4 步），再 `pnpm --filter shixizhi-mobile test:e2e`；
  网关不可达时测试会直接报错并提示起栈。

## 结构

```
apps/mobile            # Expo 应用（原型）
packages/contracts     # 纯类型包：事件信封 + payload
server/apps/{gateway,account,task}   # 微服务：每限界上下文一个，per-service Prisma
server/libs/{bus,auth,http,clock,scheduler}  # 端口与适配器，服务间唯一共享代码
infra/postgres         # schema 与数据库账号初始化
```

## 许可与边界

[MIT](LICENSE)。仓库只含源码：不含产品与过程文档、真实儿童数据、生产环境的配置与凭据、签名密钥。

- 参与方式：[CONTRIBUTING.md](CONTRIBUTING.md)
- 报告安全问题：[SECURITY.md](SECURITY.md)（请走私密渠道，不要开公开 issue）
- 密钥扫描：`.github/workflows/secret-scan.yml`，规则见 `.gitleaks.toml`
