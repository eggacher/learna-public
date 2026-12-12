# 时习之 · Learna

时习之是一款给 K12 家庭用的学习管理应用。家长拍下老师布置的作业，孩子就能按清单逐项完成、专注打卡。遇到难题可以问小书童，做错的题可以留到第二天再练。

我用了六周时间，从写产品文档到把应用部署到自己的服务器上。现在我们家日常用它安排作业、听写和复习。

[功能介绍](#功能介绍) · [安装环境要求](#安装环境要求) · [本地运行](#本地运行) · [系统架构](#系统架构) · [小书童如何讲题](#小书童如何讲题) · [运行与排查](#运行与排查) · [测试与发布](#测试与发布)

## 功能介绍

> 以下为平板实机截图，含真实学习记录，仅供本地审阅。公开前需确认素材。

### 1. 任务管理

**拍照添加任务**　拍下黑板上的作业或从相册选择作业清单。家长可以逐项核对识别结果，修改任务内容和科目，确认后保存到孩子的「今日」清单。

**专注打卡**　孩子选一项任务，开始计时。中途有事可以暂停，完成后打卡。家长可以回看每项任务用了多久、分几次完成。

| 拍照识别作业 | 查看今日任务 | 专注计时与打卡 |
| --- | --- | --- |
| ![核对照片识别出的任务](apps/mobile/previews/tablet-2026-12-12/photo-task.jpg) | ![今日任务和复习入口](apps/mobile/previews/tablet-2026-12-12/tasks.jpg) | ![数学任务的专注倒计时](apps/mobile/previews/tablet-2026-12-12/focus.jpg) |

### 2. 批改作业

拍下写好的作业，打开批改报告，就能对照原图逐题查看判定和讲评。遇到「待订正」的题，可以收录到错题本。对批改结果有疑问时，可以发起申诉。

![批改报告左侧标出原题位置，右侧显示所选题目的判定和讲评](apps/mobile/previews/tablet-2026-12-12/grading.jpg)

### 3. 知识库

老师发来的英语单元词表、语文复习资料，可以导入「资料库」。家长核对系统提取的内容后确认入库。下次听写时，孩子说出课本和单元，小书童就能从已录入的资料里找词。

| 家长录入教辅资料 | 孩子请小书童查找第四单元的词表 |
| --- | --- |
| ![资料库中已录入的英语和语文资料](apps/mobile/previews/tablet-2026-12-12/materials.jpg) | ![小书童找到 Unit 4 并给出听写入口](apps/mobile/previews/tablet-2026-12-12/dictation-request.jpg) |

### 4. 小书童解惑

#### 动画讲题

孩子可以打字、说话或拍题提问。看完提示还没弄懂，可以点「还是不会」或直接说「用动画给我讲讲」。小书童会结合前面的对话找到题目，给出完整解法。动画生成并通过检查后，孩子可以在对话里打开讲解卡，跟着画面一步步看。

| 在解答下方打开动画讲解 | 跟着动画理解鸡兔同笼 |
| --- | --- |
| ![小书童的分步解答和动画讲解入口](apps/mobile/previews/tablet-2026-12-12/tutor.jpg) | ![鸡兔同笼动画展示头数和脚数](apps/mobile/previews/tablet-2026-12-12/animation.jpg) |

#### 语文和英语听写

比如，英语老师发了第四单元的复习资料。录入后，孩子可以对小书童说「帮我听写英语第四单元的单词」。从词表中勾选要练的词，听到一个写一个，结束后对照答案检查。语文生词也可以这样练。

| 勾选要练的词 | 听写时按自己的节奏切换 | 写完核对答案 |
| --- | --- | --- |
| ![选择英语听写范围](apps/mobile/previews/tablet-2026-12-12/dictation.jpg) | ![听写播放和暂停界面](apps/mobile/previews/tablet-2026-12-12/dictation-playing.jpg) | ![听写结束后查看词表](apps/mobile/previews/tablet-2026-12-12/dictation-result.jpg) |

### 5. 错题本

批改时收录的错题和单独拍下的错题都能在这里找到。家长和孩子可以对照原题查看错因分析。系统会根据错题生成同类型练习，孩子从「开始复习」进入，换一道题再做一次，检验自己是否掌握了解法。

| 回看原题和错因 | 独立完成同类型练习 |
| --- | --- |
| ![错题列表和原题详情](apps/mobile/previews/tablet-2026-12-12/mistakes.jpg) | ![今日复习的练习题和作答区](apps/mobile/previews/tablet-2026-12-12/practice.jpg) |

### 6. 学情分析

家长可以按天回看任务和专注记录，查看近 7 天的单轮专注达成率，以及近 14 天错题集中的知识点。点「去错题本看看」，就能回到具体题目，和孩子一起决定接下来练什么。

### 7. 多孩档案

一个家长账号可以为多个孩子分别建立档案。切换档案后，就能查看对应孩子的任务、错题和学情。

| 学情与每天的任务记录 | 添加或切换孩子档案 |
| --- | --- |
| ![专注达成率、错题分布和每日任务](apps/mobile/previews/tablet-2026-12-12/insight.jpg) | ![我的页面中的孩子档案和学习空间](apps/mobile/previews/tablet-2026-12-12/profiles.jpg) |

## 安装环境要求

**本地体验可以使用普通开发机。** 启用真实作业批改时，需要一台能运行 Python 图像处理服务的 NVIDIA GPU 主机，以及支持图片输入的视觉模型 API。GPU 服务可以部署在另一台服务器上，开发机和孩子使用的手机、平板都无需配备 NVIDIA 显卡。

| 使用场景 | 需要准备什么 |
| --- | --- |
| 本地体验、开发和测试 | Node.js 22 或更高版本、pnpm 9（项目锁定 9.15.9）、Docker 和 Docker Compose v2。PostgreSQL 与 RabbitMQ 由 Compose 启动。默认使用模拟服务，无需模型密钥。 |
| 接入已有的 GPU 服务 | 在上述环境中配置后端可访问的服务地址、服务令牌和视觉模型凭据。开发机无需安装 Python 或 CUDA。 |
| 自行部署试卷图像处理服务 | Linux 主机、NVIDIA 显卡及兼容 CUDA 12.6 的驱动、支持 CDI 的 Docker、Docker Compose v2、NVIDIA Container Toolkit，以及下列三组模型权重。 |

### 试卷图像处理需要多大显存

项目用 **GeForce RTX 3060（12 GB 显存）** 做过实机验证。对同一张作业照片连续执行 20 次增强时，`nvidia-smi` 观察到该进程占用约 8,108 MiB 显存。这组数据只覆盖单请求图像增强，未包含切题和并发负载。项目尚未验证完整批改流程的最低显存要求。

Python 服务通过 FastAPI 提供接口，使用 UVDoc 做几何矫正、DocRes 做图像增强，并结合方向识别和 OCR 生成候选题框。批改服务再将处理后的图片交给视觉模型判题。自建 GPU 服务时，容器镜像已包含 PyTorch 2.7.1、CUDA 12.6 和 cuDNN 9，其他 Python 依赖在构建时安装。

## 本地运行

### 启动后端和移动端

在仓库根目录打开终端。首次运行时从示例创建 `.env`，已有配置可跳过复制步骤。等 PostgreSQL 和 RabbitMQ 就绪后再执行迁移。

```bash
pnpm run setup
cp .env.example .env
pnpm dev:infra
pnpm migrate
pnpm build
pnpm dev
```

网关默认监听 3000 端口。保持后端运行，在另一个终端从仓库根目录启动移动端。

```bash
pnpm install --filter shixizhi-mobile
pnpm --filter shixizhi-mobile start
```

Web 调试默认连接 `localhost:3000`。真机使用同一网络中开发机的局域网地址，在 `apps/mobile/.env.local` 中设置 `EXPO_PUBLIC_API_BASE_URL=http://<开发机局域网 IP>:3000`。修改后重启 Metro 并重载应用。

也可以从根目录运行 `pnpm up`，用 Docker Compose 启动应用服务。试卷图像处理服务有独立的 Compose 配置，需要在 GPU 主机上单独启动。

### 在 GPU 主机上部署图像处理服务

若已有可用的图像处理服务，直接跳到[接入真实批改](#接入真实批改)。

先在 GPU 主机上运行 `nvidia-smi` 检查驱动，再运行 `nvidia-ctk cdi list` 确认可以看到 [Compose 配置](server/doc_preprocess/docker-compose.yml)使用的设备 `nvidia.com/gpu=0`。

模型权重需自行准备。按[图像处理服务说明](server/doc_preprocess/README.md)核对文件和校验值，在 GPU 主机的 `server/doc_preprocess/.env` 中填写以下配置。路径使用宿主机上的绝对路径，令牌使用自行生成的随机值。

| 变量 | 内容 |
| --- | --- |
| `DOC_SERVICE_TOKEN` | 供批改服务调用的令牌，仅允许服务账号读取 |
| `UVDOC_WEIGHTS_DIR` | 包含 `config.json`、`preprocessor_config.json` 和 `model.safetensors` 的 UVDoc 目录 |
| `DOCRES_WEIGHTS_FILE` | DocRes 权重文件 `docres.pkl` |
| `ORIENTATION_MODEL_FILE` | 文档方向模型文件 `doc_ori.onnx` |

在 GPU 主机的仓库根目录执行以下命令。首次构建需要下载基础镜像和 Python 依赖，等模型加载完成后再检查就绪状态。

```bash
cd server/doc_preprocess
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:31888/health/ready
```

默认端口只监听 GPU 主机的回环地址。就绪接口返回 `{"status":"ready"}` 表示模型已加载。完整批改还需要下面的判题配置。

### 接入真实批改

在应用后端的**仓库根目录**编辑 `.env`，更新已有变量并补齐缺失项。下例适用于后端进程和 GPU 服务运行在同一台主机，或已将远端服务转发到本机 31888 端口的情况。

```dotenv
GRADING_PROVIDER=gpu
GRADING_GPU_PREVIEW_URL=http://127.0.0.1:31888
GRADING_GPU_PREVIEW_TOKEN=<与图像处理服务的 DOC_SERVICE_TOKEN 一致>
VISION_BASE_URL=<支持图片输入的 OpenAI 兼容接口基址>
VISION_MODEL=<视觉模型名称>
VISION_API_KEY=<视觉模型密钥>
```

将占位符替换为实际值。批改服务会在接口基址后追加 `/chat/completions`。如果后端运行在容器中，`127.0.0.1` 指向容器自身，请填写从批改容器可访问的服务地址。

保存后重启 `pnpm dev`，提交一张自制测试卷，核对批改报告中的原图、题框和逐题结果。默认配置 `GRADING_PROVIDER=fake` 生成模拟报告。切换到 `gpu` 后，缺少服务地址、令牌或视觉模型密钥会导致批改服务启动失败。

<details>
<summary>远程 GPU 联调与评测工具</summary>

- 只需开启真实批改时，按上面的方式配置并运行 `pnpm dev`。`pnpm dev:llm` 还会启用真实出题、判定、分类、解惑和语音识别，需另行配置相关凭据。
- [远程联调脚本](scripts/dev-gpu-preview.sh)适用于已配置 SSH 免交互登录、远端令牌文件位于 `~/learna-doc-preprocess/.env（脚本当前固定读取 zero 用户的家目录）` 的环境。运行 `GPU_PREVIEW_SSH_TARGET=user@host pnpm dev:gpu-preview llm` 可自动读取令牌、建立隧道并启动真实模型栈。
- 用 `pnpm report` 启动报告页。评测看板位于 [apps/eval-dashboard](apps/eval-dashboard)。

</details>

## 系统架构

手机和平板共用一套 Expo 和 React Native 客户端。请求从网关进入，按业务分给九个 NestJS 服务。以一道错题为例，批改服务保存判定，错题本管理收录状态，复习服务安排练习，学情服务汇总结果。

```mermaid
flowchart TB
    client["手机 / 平板 · Expo + React Native"]
    gateway["gateway · 鉴权、路由、请求追踪"]
    services["九个业务服务 · NestJS"]
    client -->|HTTP| gateway
    gateway -->|转发请求| services
    services -->|Prisma| db[("PostgreSQL + pgvector<br/>每个服务独立的 schema 和账号")]
    services -->|发布事件| bus["RabbitMQ"]
    bus -->|投递事件| services
    services -->|按需调用| providers["模型与语音服务<br/>GPU 图像处理 · LibreOffice"]
```

### 从功能找到代码

| 要了解的功能 | 服务与职责 |
| --- | --- |
| 家庭与任务 | [account](server/apps/account) 管理账号和孩子档案，[task](server/apps/task) 记录任务、专注轮次和打卡结果。 |
| 拍照批改与错题 | [grading](server/apps/grading) 管理批改报告和申诉，[mistake](server/apps/mistake) 管理错题、知识点分类和相似题检索。 |
| 复习与学情 | [review](server/apps/review) 安排复习、生成练习并判定作答，[insight](server/apps/insight) 汇总学习记录、知识点掌握情况和周报。 |
| 资料与解惑 | [material](server/apps/material) 解析教辅资料并提供检索，[tutor](server/apps/tutor) 处理对话、听写和动画讲解。 |
| 消息通知 | [notify](server/apps/notify) 管理设备注册和推送投递。 |

客户端代码在 [apps/mobile](apps/mobile)，接口和事件的 TypeScript 类型在 [packages/contracts](packages/contracts)。[gateway](server/apps/gateway) 负责校验身份和请求路由。各服务只读写自己的数据，查询其他服务的数据时走内部 HTTP。

### 一道错题如何进入复习计划

在批改报告中确认收录后，错题本保存题目，复习和学情服务再各自处理收录事件。各服务先提交自己的数据库事务，再通过 RabbitMQ 通知订阅方。下图的虚线表示异步事件。

```mermaid
flowchart TD
    grading["grading · 生成批改报告"] -->|用户确认收录| entry["mistake · 保存错题"]
    entry -.->|错题已收录| review["review · 安排复习"]
    entry -.->|错题已收录| insight["insight · 更新学情"]
    review --> practice["孩子完成练习"]
    practice --> result["review · 保存作答结果"]
    result -.->|作答完成| insight
```

如果申诉后原题改判为正确，错题本会撤销这次批改提供的错误依据。若同一道题还有其他有效来源，仍会保留。整题状态发生变化时，复习和学情服务会据此调整安排和统计。消费者按事件 ID 去重，避免重复投递造成重复处理。

## 小书童如何讲题

孩子先拍一道题，再点「还是不会」。第二条消息没有题干，小书童需要从前面的对话里找到孩子指的那道题。

1. **读题和分流。** 小书童先判断提问意图和情绪。遇到需要优先处理的严重情绪信号时，直接返回预设回应。普通提问按需查询资料或错题。
2. **保留题面。** 拍图提问时，模型在生成回答的同时转写题目。服务端把转写保存在孩子的消息上，后续追问可以直接引用。
3. **核对追问。** 模型给出的文字题面必须能在本轮原文、近期对话或已保存的转写中找到。漏填或校验失败时，程序在同一段历史里回找，优先采用最近一条有效消息中已保存的题面。
4. **先发解答，再补动画。** 满足动画生成条件时，服务端用选定的题面独立解题并生成 HTML。页面通过静态检查和无头浏览器逐幕验证后，讲解卡才会出现在对话中。动画生成失败时，孩子仍能阅读文字解法。

相关代码见[解惑流程](server/apps/tutor/src/tutor/pipeline/tutor-pipeline.ts)、[题面校验](server/apps/tutor/src/tutor/pipeline/problem-text.ts)和[动画生成](server/apps/tutor/src/animation/freepage/freepage-lane.ts)。

### 模型结果如何校验

| 场景 | 模型负责 | 程序如何处理 |
| --- | --- | --- |
| 作业批改 | 识别题干、作答并给出判定 | 对支持的算式用整数和分数运算复核。置信度不足时交给人工确认。 |
| 知识点归类 | 从候选路径中选择知识点 | 校验路径是否存在，无法匹配时允许留空。 |
| 错因分析 | 从题图推断可能的错误原因 | 将推断单独展示，供家长参考。复习调度独立于这份推断。 |
| 拍图转写 | 读取图片中的题目 | 转写沿用模型读图结果。图片读错时，后续讲解也可能沿用错误题面。 |

## 运行与排查

批改、对话回复和教辅解析都需要等待外部服务。系统先把任务写入数据库，后台进程领取后执行。如果进程在发布时重启，领取超时的任务可以被重新领取。

| 想查什么 | 从哪里看 |
| --- | --- |
| 最近的模型调用是否变慢、失败是否增多 | 在 Grafana 查看 Prometheus 采集的调用量、延迟和错误率。 |
| 某次请求经过了哪些服务 | 用 `traceId` 关联网关、业务服务日志和模型调用记录。 |
| 某一轮解惑为什么走了这个分支 | 按孩子的消息 ID 查询模型调用，结合 `turnTrace` 查看意图、工具结果和题面来源。 |

在配置了数据库连接的源仓库根目录，可以用[只读查询脚本](scripts/llm-calls.mjs)查看最近一小时的解惑调用。第二条命令中的消息 ID 取自孩子发出的那条消息。

```bash
node scripts/llm-calls.mjs --service tutor --since 1h
node scripts/llm-calls.mjs --service tutor --messageId '<孩子消息 ID>'
```

脚本默认输出摘要。`LlmCall` 中的请求和响应原文可能包含孩子的对话和作业内容，按 30 天清理。决策记录 `turnTrace` 只保存枚举值。推送横幅会省略孩子原话和学习细节。

## 测试与发布

源仓库的 GitHub Actions 工作流在合入 `main` 后依次执行三项检查。

| 命令 | 验证内容 |
| --- | --- |
| `pnpm build` | 编译共享契约、后端库和服务。 |
| `pnpm test` | 运行单元测试和经网关访问真实服务的集成测试。 |
| `pnpm smoke` | 从应用入口验证主要业务流程能否走通。 |

集成测试和冒烟测试使用独立的数据库容器、RabbitMQ 虚拟主机和模拟模型。比如验证拍图追问时，测试会核对动画产物的题面指纹，确认讲解对应刚拍的题。移动端另有 Playwright 端到端测试，启动后端后运行 `pnpm --filter shixizhi-mobile test:e2e`。

三项检查通过后，自托管运行器先备份数据库，再通过 Docker Compose 重建服务，最后检查服务健康状态。完整门禁依赖源仓库中的测试资料和发布配置，公开快照只包含其中一部分。

## 关于这个项目

公开仓库 `learna-public` 按快照同步源码，采用 [MIT 许可](LICENSE)。产品设计、调研文档、生产配置和密钥由源仓库单独管理。两个仓库的提交历史彼此独立，修复会随后续快照同步。反馈问题请参阅[参与方式](CONTRIBUTING.md)，安全问题请按[安全说明](SECURITY.md)私密反馈。
