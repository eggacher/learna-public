# 时习之（Learna）

家长主导的 K12 学习管理应用（「老大」= 家长，孩子是执行角色）。Expo 前端 + NestJS 微服务后端。
与用户沟通、代码注释、commit message 一律中文；标识符英文。

## 上手路径

- **改后端代码前**：读 `docs/4.技术决策与横切约定.md` —— D1–D9 是已拍板结论，与你的直觉冲突时以它为准（例：D1 微服务通讯纪律、D5 API 约定、D6 事件信封）。
- **领取切片任务前**：读 `docs/issues/` 下的当前切片卡。卡的**进度区是多会话同步点**：开工先读（避免与并行会话撞车）、完工回写。切片六步工作流与测试约定见 `docs/5.切片计划与AC映射.md`。
- **领域口径存疑时**：查 `docs/3.DDD-架构设计.md`（术语与聚合边界）；产品行为查 `docs/1.PRD.md`；验收标准查 `docs/2.PRD-验收用例.md`（AC-编号）。

## 协作纪律

- 先讨论、用户拍板后再动手；未决事项标「待确认」，禁止编造规则或字段。
- 发现文档与代码冲突：以代码现状继续工作，并在回复中指出冲突，由用户裁决。
- git：按逻辑单元拆 commit（后端 / 前端 / docs 各自独立），message 风格对齐 `git log` 现有格式（`feat:`/`fix:`/`docs:` + 中文标题 + 正文）。工作区里**别人的未提交改动不碰、不混入自己的 commit**（当前 `apps/mobile` 常有用户自己的视觉改动在途）。
- **分支纪律（2026-11-10 起）**：`main` 不做直接修改，只接受 `dev` 合并，合并时机由用户示意（对应可部署状态，不经示意不 push `main`）；系统规划与文档改动直接在 `dev` 提交并 push `origin dev`；新功能从 `dev` 切 `feature/*` 分支开发，建议 worktree 隔离（`git worktree add ../learna-<名> -b feature/<名> dev`，worktree 内需独立 `pnpm install`，`node_modules`/`.data` 不共享），完成后合回 `dev`。
- **完工门禁**：`pnpm build` && `pnpm test` && `pnpm smoke` 三者全绿才算完成，随后回写切片卡进度区。

## 文档归属

- **研究与调研**：模型能力、外部项目分析、技术选型资料和实验研究记录统一放在 `docs/research/`；开展研究前先查此目录的已有结论。
- **切片设计**：范围、已拍板规则、接口契约、开发进度和验收清单放在 `docs/issues/` 对应切片卡；研究过程留在研究文档，切片卡通过相对链接引用结论。
- **移动文档后**：同步修正仓库内的引用链接。

## 代码规范

风格以现有代码为范式：`server/apps/account/src/auth/auth.module.ts`（文件结构、校验、错误处理、分区的完整样板）。

- **可读性硬规则**（对照样板逐条自查，任一条不满足即视为未完成）：
  - 文件头 `/** 职责一句话（+ 退场/替换说明） */`；非自明逻辑（日期换算 trick、行锁动机、用 ULID 当创建序等）前写一行「为什么」注释，解释意图而非复述代码。
  - 函数体、`if`/`try` 分支、Controller 方法体一律展开多行；单行仅限纯表达式（简短 map/filter 回调）。
  - 命名用完整动词短语：`requireParent`、`traceOf`、`validateNickname`、`toProfileDto`；`dto`、`fields`、`locked` 这类省略名展开或补职责注释。
  - 类型写实：Prisma 事务回调用 `Prisma.TransactionClient`，参数/返回用具名或推导类型；`any` 出现即未完成。
  - 文件内分区：校验/帮助函数 → Service → Controller → Module，区块间空行；单个文件超过约 200 行拆文件。

- **结构**：前后端分离——`apps/` 只放前端；后端整棵在 `server/`（`apps/` 服务、`libs/` 共享库、`smoke/`）。包名 `@server/*` 仅后端可用；`@learna/contracts` 是纯类型包，禁止放运行时代码，Prisma 类型不得进入 contracts。
- **HTTP**：错误一律 `ProblemError` 抛出、全局 filter 转 problem+json；错误码 `type` 前缀按发出组件（gateway 用 `AUTH_*`/`GATEWAY_*`，各服务用上下文名如 `ACCOUNT_*`/`TASK_*`），细则见 doc4 D5。响应码：POST 建资源 201，其余端点显式 `@HttpCode(200)`。
- **NestJS**：import 语句一律在文件顶部；Controller 保持薄（校验 + 委托），业务逻辑在 Service；body 字段以 `unknown` 接收，用 `validateXxx` 帮助函数窄化类型（strict 模式下用手写校验，保持与范式文件一致）。
- **ID 与事件**：对外标识统一 ULID（`newId()`，来自 `@server/http`）；领域事件经 `EVENT_TYPES` 常量 + `makeEnvelope` 发布，**事务提交成功后**再 publish（D3）。
- **Prisma**：每服务独立 schema 与迁移（迁移手写 SQL，与 `schema.prisma` 对齐）；multiSchema 已 GA，不写 `previewFeatures`；client 显式 `output = "../src/generated/client"`，nest-cli 的 assets 已负责拷贝；`src/generated/` 不入库。
- **测试**：vitest，按 AC 场景组织用例名（如 `AC-039 注册 > 重名 409`），走 gateway 真实集成（随机用户名隔离数据），以 mock 重、离真实链路远的单测为反模式。

## 本仓库踩过的坑（直接受益，别再踩）

- 装新依赖后 `nest start --watch` 不感知：**重启 `pnpm dev`**。
- **watch 栈改了契约包或 Prisma schema，光保存文件不会生效**：改 `packages/contracts` → 在**跑着栈的工作区**里 `pnpm --filter @learna/contracts build`（watch 读的是契约包的 `dist`；不重建就编译报错、进程不重启，旧代码继续服务）。改 Prisma schema → `prisma generate` 之后**重启 watch 进程**（generate 重写的是 `src/generated/`，重新编译后 `dist-dev/generated/` 里的运行时副本仍是旧的，重启才重新拷贝；新代码配旧运行时，第一次写新列就抛 `Unknown argument`）。
- 数据库迁移统一走根目录 `pnpm migrate`（它负责导出 `.env` 再调 prisma）。
- 模拟器/真机访问本机后端用局域网 IP，`localhost` 不通。
- 「后端代码看不见」先查 `~/.gitignore_global` 是否有 `server` 条目（历史上发生过）。
- **服务栈两个 profile，由启动命令决定**：日常体验真模型跑 `pnpm dev:llm`（一键切出题/判定/分类/tutor/语音/批改六个开关，复用 `VISION_*` 凭据与百度 OCR 密钥）；**`pnpm test`/`pnpm smoke` 由 `scripts/gate-stack.sh` 自动起一次性全 fake 门禁栈（端口 31xx + 独立 DB 容器 `learna-gate-db` + RabbitMQ vhost `learna-gate`，与日常栈零共享），不需要也不能靠切 `pnpm dev` 过门禁**——日常栈跑 dev:llm 时直接跑门禁即可，互不干扰。开关在服务进程启动那一刻定格，改 `.env` 不影响已在跑的进程，切 profile 必须重启。llm 栈跑门禁既烧钱，又会在供应商故障时把「环境问题」变成一片假红；需要分类/判定成功的用例自己造前提（写库或发事件），不靠拉长 timeout 或真模型。门禁栈服务日志在 `/tmp/learna-gate/`，报错先翻那里；门禁库缺迁移/扩展时 `docker rm -f learna-gate-db` 重建即可（init 脚本会补齐）。
- **换工作区跑门禁前先清动画产物行**：`learna-gate-db` 容器名全局唯一，各 worktree 的门禁共用同一个库，文件存储却按工作区隔离（各自的 `.data-gate/`）。别的 worktree 留下的 READY 产物行会让指纹缓存命中而文件不在：拉卡片 HTML 404、集成用例假红（表象：库里产物 READY、消息挂卡成功、唯独 `fetch(card.url)` 404）。清之前先确认没有别的会话在跑门禁——`pgrep -f gate-stack` 无输出、`lsof -nP -iTCP:3100-3199 -sTCP:LISTEN` 为空——再动手：删到正在跑的那一轮的产物行，对方的出卡用例会假红。清法：`docker exec learna-gate-db psql -U tutor_user -d learna -c 'SET search_path TO tutor; DELETE FROM "AnimationArtifact";'`，替身几秒内重新生成。
- **判断 `useFocusEffect` 是否需要**：Tab 页面不会重新挂载，数据变了不重取就一直显示旧值（S7 学情页就这么错过一次）。列表/看板类 Tab 页回到前台要重取。
- **Android 真机拉起 App**：先 `adb reverse tcp:8081 tcp:8081`（3000 同理，直连 gateway），再用启动器图标或 `adb shell monkey -p com.shixizhi -c android.intent.category.LAUNCHER 1` 拉起。调试包不带 dev launcher，`shixizhi://expo-development-client/?url=…` 这类换 bundle 的 deep link 在它上面**不生效**（2026-11-28 S24 spike 实测），别照旧文档试；包启动后直接连 `localhost:8081`。**不要用 `exp://192.168.x.x:8081`**——那会拉起 Expo GO 的 launcher，永远卡在启动页（坑过一次）。另外要验证新代码先 `am force-stop com.shixizhi` 再拉起，只把任务带到前台不会重载 JS。
  - 例外（S24 spike 实测）：用 `expo run:android` 新构建的调试包**没有 dev launcher**，上面那条 deep link 不生效，App 直接连 `localhost:8081`。换 bundle 改用 `adb reverse tcp:8081 tcp:8082` 把 8081 指到另一个 Metro，再 `am start` 拉起即可。
- **网关 CORS 的允许方法要跟着新接口走**：浏览器端（expo web、Playwright e2e）对 `PUT`/新方法会先发预检，`cors.ts` 的 `Access-Control-Allow-Methods` 漏掉它时请求在浏览器侧直接被拦，原生端却完全正常——只看手机真机查不出。新增 HTTP 方法时同步 `server/apps/gateway/src/cors.ts`（S33 的 `PUT … /time-correction` 就这么踩过一次）。
- **WebView 包着展示内容要防吃手势**：react-native-webview 在 Android 上不响应 `pointerEvents` prop（不是 ReactViewGroup），裸放会吃掉外层 ScrollView 滚动和 Pressable 整行点击；必须套一层普通 View 外壳写 `pointerEvents="none"`（`components/math/math-text.tsx` 是现成范式，RN 源码依据：`canChildrenBeTouchTarget(NONE)=false` 时外壳 onInterceptTouchEvent 返回 true 拦走子触摸）。
- **真机报「网络丢失了」先查两处**：① Mac 局域网 IP 是否漂移（DHCP 会重新分配），`ifconfig` 对一下 `apps/mobile/.env.local` 里的 IP，治本去路由器绑静态租约；② `EXPO_PUBLIC_*` 是打包时内联的，改完 `.env.local` **必须重启 Metro 且手机重载 App** 才生效。
- **真实模型调用集体报 HTTP 400 先看订阅**：方舟 `CodingPlan` 过期时，走 `https://ark.cn-beijing.volces.com/api/coding/v3` 的调用（解惑、批改、分类、抽取、听写）统一回 `InvalidSubscription`。用 `node scripts/llm-calls.mjs --service tutor --since 1h` 看 `errorSummary`/`httpStatus` 十秒定位，别去改代码；续订或换 `VISION_BASE_URL`+凭据即可。
- **换模型端点要同时换模型名**：`api.deepseek.com` 只认 `deepseek-flash` / `deepseek-v4-pro`，把方舟的 `deepseek-v4-1-flash-261017`、`doubao-seed-2-1-pro-*` 之类原样带过去会回 `invalid_request_error`（HTTP 400，文案里会直接列出可用模型名）。`.env` 里受影响的至少四处：`VISION_MODEL`、`TUTOR_CLASSIFIER_MODEL`、`TUTOR_GENERATOR_MODEL`、`EXTRACTION_MODEL`、`TUTOR_FREE_PAGE_MODEL`；改完**必须重启栈**（env 在进程启动时定格）。定位手段：`node scripts/llm-calls.mjs --service tutor --since 1h`，`status=ERROR` + `httpStatus=400` 一眼可见，`--full` 能看到供应商原始报错。
- **批改要真实跑，起栈方式不一样**：`pnpm dev:llm` 只是把 `GRADING_PROVIDER` 改成 `gpu`，缺 `GRADING_GPU_PREVIEW_URL/TOKEN` 时 grading **启动即崩**（日志 `GRADING_PROVIDER=gpu 需要环境变量 …`）。真实联调要用 `pnpm dev:gpu-preview llm`：脚本自动 `ssh deploy@192.0.2.10` 建 31888 隧道、从服务器 `.env` 读令牌再起栈，退出时关隧道。换端点时别忘了 `EXTRACTION_BASE_URL`/`EXTRACTION_API_KEY` 也要跟着换，否则资料抽取仍打旧供应商。
- **OPPO/一加真机上聚焦密码框整屏黑**：系统会切到 `com.oplus.securitykeyboard`（安全键盘），切换瞬间 App 画面全黑，按返回键恢复；`dumpsys input_method | grep mCurId` 能看到 IME 变了。这不是布局或 RN 代码问题（改版前后都能复现），排查时先排除它，别为它改页面结构。绕过：`adb shell pm disable-user --user 0 com.oplus.securitykeyboard`（恢复用 `pm enable com.oplus.securitykeyboard`），或在设置里关掉安全键盘；实测禁用后密码框聚焦渲染正常、`mCurId` 回到搜狗输入法。
- **构建镜像要下载依赖，外网一慢就整条部署卡住**：服务器到 `registry.npmjs.org`、`binaries.prisma.sh` 慢时，
  `docker compose … up -d --build` 会长时间停在 `pnpm install` 或 Prisma 引擎下载（CPU 近 0、镜像不更新）。
  产线 `.env` 配了 `NPM_REGISTRY` / `COREPACK_NPM_REGISTRY` / `PRISMA_ENGINES_MIRROR`（指向 npmmirror），
  compose 以 build args 传进 Dockerfile；仓库默认仍是官方源，换机器不用改仓库。CI 的 `pnpm install`
  （门禁栈工作区）另由 runner 用户 `~/.npmrc` 决定。
- **重启服务栈前先清僵尸进程**：多会话并行容易堆出多代 nest 进程互相抢端口，旧代网关活着但下游 child 已死不自动拉起，表象是 504/proxy error。清法：`pkill -f "learna/server"`，再用 `lsof -nP -iTCP:3000-3009 -sTCP:LISTEN` 确认端口干净（且监听端口与 `.env` 端口规划一致）后再起栈。
- **日常栈（nest --watch）与 `pnpm build`/门禁栈的产物目录已隔离**：dev watch 用 `tsconfig.dev.json` 输出到 `dist-dev/`，`pnpm build` 与门禁栈用默认 `dist/`，互不抢占、可并行跑（历史上 build 抢 dist 曾致九服务集体 `Cannot find module` 崩掉）。若看到 `dist-dev` 相关报错，先确认服务 `start:dev` 带了 `--path tsconfig.dev.json`。
