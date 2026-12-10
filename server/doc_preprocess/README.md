# 作业图像处理预览服务

本服务当前用于验证增强和切题候选。两个接口仍返回 `needs-review` 复核提示：OCR 粗裁可能漏掉图形或笔迹，切题区域与跨栏建议尚未完成归属验收。按 S11 拍板，日常流程已改为自动批改——流水线直接消费这些候选，并在报告里提示可能遗漏；预览保留为排障入口。

## 启动条件

- Linux 主机有可用 NVIDIA GPU、Docker Compose v2 和 NVIDIA Container Toolkit；当前 Compose 使用 CDI 设备 `nvidia.com/gpu=0`。
- UVDoc 目录包含 `config.json`、`preprocessor_config.json`、`model.safetensors`；DocRes 权重为单独的 `docres.pkl`；文档方向模型为 `doc_ori.onnx`（PP-LCNet_x1_0_doc_ori 经 paddle2onnx 转为 ONNX，来源与哈希见下方「复现与验证」）。模型不放进镜像或 Git。
- 在本目录创建仅服务账户可读的 `.env`，设置 `DOC_SERVICE_TOKEN`、`UVDOC_WEIGHTS_DIR`、`DOCRES_WEIGHTS_FILE`、`ORIENTATION_MODEL_FILE`；路径为宿主机绝对路径。令牌应使用随机值，不能提交到仓库。缺任一项时服务拒绝启动，不会静默退回旧的方向规则。
- 默认只监听宿主机 `127.0.0.1:31888`；其他机器可通过受控的私网通道访问。`DOC_LISTEN_ADDRESS` 和 `DOC_LISTEN_PORT` 可覆盖监听地址及端口。

在本目录执行 `docker compose up -d --build`。模型加载完成后，`GET /health/ready` 返回 `ready`；这只表示模型已加载，**不表示图像质量已验收**。容器只启动一个工作进程；请求槽繁忙时返回 503，稍后可重试。

网络较慢时可试用离线构建：先从可信来源下载 `requirements-runtime.txt`、PyTorch 2.7.1 和 torchvision 0.22.1 及其依赖的 Linux / Python 3.10 CUDA 12.6 wheel 到本目录 `wheelhouse/` 并校验来源，再执行 `bash scripts/build_offline_trial.sh`。脚本只把源码、依赖与 Dockerfile 送入构建上下文，兼容旧版 Docker 构建器；需要当前用户有 Docker 权限。构建成功后使用 `docker compose -f docker-compose.yml -f docker-compose.offline-trial.yml up -d --no-build`，该方式仍需拉取 Python 基础镜像和安装系统动态库。此路径当前尚在实机验证中。

## 内部接口

`POST /api/v1/enhance` 和 `POST /api/v1/segment` 接收 multipart 的 `file`，请求头 `X-Service-Token` 必须与配置一致。支持 JPEG/PNG；不在服务日志输出识别文字或图像。

- 增强返回 PNG 的 `image_base64`、`width`、`height`、方向判定 `orientation` 和复核原因。方向由四方向分类模型判定（不再按宽高比固定旋转），`orientation` 包含模型标签 `label`、需施加的顺时针纠正角 `correction`、分数 `score` 与领先幅度 `margin`。
- 方向判定不可靠（第一名与第二名分数领先幅度低于 `0.3`）时不旋正也不返回图像，而返回 HTTP 422 与 `{"code": "ORIENTATION_UNCERTAIN"}`；批改服务据此落 `IMAGE_ORIENTATION_UNCERTAIN`，提示用户把作业纸摆正重拍。宁可重拍，也不用可能倒置的页面产出报告。
- 增强的方向判断、OCR 包络裁剪、几何回正和增强均为待验收方案。
- 切题接收增强图，返回同一像素坐标系的 `questions`、`unassigned`、`association_suggestions` 和复核原因。坐标格式为 `[x1, y1, x2, y2]`；建议不改变未归属区域的状态。共同材料在每个候选的 `materials` 中。
- 未找到可靠分栏时，尝试生成单栏候选，并标明页面分栏尚未确认；无法归属的区域保留待复核。HTTP 成功仅表示生成了预览，并不意味着适合判题。

Learna 的批改服务提供 `POST /api/v1/children/{childId}/grading-images/{imageId}/gpu-preview`：需通过网关登录及孩子归属校验，图片必须属于该孩子。设置 `GRADING_GPU_PREVIEW_URL` 和 `GRADING_GPU_PREVIEW_TOKEN` 后启用；未配置时返回 503。当前服务器只监听回环地址，项目在其他主机运行时需要先建立受控的 SSH 隧道。响应包含预览标识 `previewId`、增强图的 `imageBase64`、尺寸、百分比题框和复核原因；服务保存不可变增强图及候选快照，不创建报告或自动批改。

`GET .../gpu-preview/{previewId}` 可读取增强图及其草稿；`PATCH` 同一路径接收 `{ expectedRevision, questions }`，每题包含名称、正文区域和共同材料。兼容旧请求 `{ expectedRevision, regions }`，按当前题目顺序只更新正文区域。保存校验坐标、结构及版本，返回新版本，冲突返回 409；原始候选、待归属区域和建议仍保留。`GET /api/v1/children/{childId}/grading-images/gpu-preview-latest` 查找该孩子最近的预览引用。以上读取与草稿均不改变待复核状态，不触发批改。

`POST .../gpu-preview/{previewId}/confirm` 需要 `Idempotency-Key` 和 `{ expectedRevision, acknowledgedPage: true, taskId?: string | null }`。用户明确核对整页后，接口冻结草稿并创建报告；保存与确认并发时以版本和确认状态互斥。批改读取同一不可变增强图及确认的正文/材料区域，不重新增强或切题。具体判题供应商仍由批改服务配置决定。

移动端构建时设置 `EXPO_PUBLIC_GPU_PREVIEW_ENABLED=true` 才显示预览入口。预览可逐区域调整，复制、删除、拆出及合并题目，添加共同材料或引用待确认区域、跨栏与小问建议，并可保存和恢复草稿。用户明确核对整页和待确认区域后可确认批改；改动该环境变量后需重启 Metro 并重新加载应用。

本机开发可在确认日常数据库迁移已就绪且服务端口空闲后运行 `pnpm dev:gpu-preview`（替身判题）或 `pnpm dev:gpu-preview llm`（沿用 `dev:llm` 供应商配置）。脚本通过 SSH 读取服务器服务凭据、建立本机回环隧道并启动日常栈，退出时只关闭自己创建的隧道；默认服务器 `deploy@192.0.2.10`，可通过 `GPU_PREVIEW_SSH_TARGET` 和 `GPU_PREVIEW_TUNNEL_PORT` 覆盖。移动端 Metro 需单独以 `EXPO_PUBLIC_GPU_PREVIEW_ENABLED=true` 启动。脚本不会执行数据库迁移或停止已有日常栈。

## 复现与验证

`scripts/verify_docres.py`、`scripts/compare_uvdoc.py` 和 `scripts/verify_uvdoc_colors.py` 接收本机模型及授权样张路径；`scripts/preview_enhancement.py` 在新输出目录生成待复核样张；`scripts/evaluate_orientation.py` 对给定样张逐方向打印方向模型结论与独立 OCR 信号（只输出统计，不打印识别文字）。脚本参数通过 `--help` 查看，输出图包含作业内容，应按原始照片同等保护。

本次方向验证的 ONNX 权重由 `PaddlePaddle/PP-LCNet_x1_0_doc_ori`（快照 `d3b95a6dff5fe8a94f2748e12b61cb26818a0df8`，Apache-2.0）经 `paddle2onnx 2.1.0`、opset 14 转换得到，`doc_ori.onnx` 的 SHA-256 为 `881d7103e2fafdeaaa9e949504025591b021a84b7373db1e27bb42e9180ed7d0`；替换权重后应重新核对四方向判定与 `0.3` 门槛。

本次验证的 UVDoc 文件来自 `PaddlePaddle/UVDoc_safetensors`，模型仓库快照为 `bfa6aad03b549c7e2cf89cefd2fb02ba3bef2ae4`，`model.safetensors` 的 SHA-256 为 `65f980e3083b4919d962d7b4c8ddb42a926dc8b36f4909944746cf2d7b7325dc`。本次 DocRes 权重 SHA-256 为 `1d6a89d754fe1e58ffd1865eab0ef3f03344798d39197b2d9a77ce4fbc8c02fd`；替换权重后应重新验证效果。

容器构建、重启恢复、人工确认、跨栏及真实批改链路尚未全部验证。
