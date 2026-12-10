# S21 单机监控配置（待验收）

本配置独立于业务 Compose，加入已有 `learna_default` 网络抓取内部指标。业务镜像必须先更新至包含 S21 指标端点的版本；网关使用容器内部 9464，其余服务使用业务端口。Prometheus 数据和 Grafana 配置分别存在独立 Docker 卷，保留 30 天；未配置存储大小上限，磁盘空间告警尚不能代替容量规划。

监控容器日志轮换使用 `monitoring-logging.override.yml`（每文件 50 MB、最多 5 个），服务器副本在 `~/.config/learna-monitoring/monitoring-logging.override.yml`；以后操作监控 Compose 时需同时通过 `-f` 指定此文件，否则可能移除轮换配置。

**监控栈必须从产线 checkout `/home/deploy/learna` 起，不要用遗留的 worktree 目录。** 2026-12-10 排查确认：当时三个监控容器由 `/home/deploy/learna-s21`（停在 `77b9192`）起，`grafana` 挂的是那份旧 `learna.json`（7 个面板），仓库已更新到 12 个面板（`aa5036f`）却始终不生效——Grafana 里看不到解惑（S32）四个面板就是这一条导致的。隔离目录里改 dashboard / alerts 都不会进入容器，且没有报错，只有比对容器挂载路径才发现。当天已把三个容器改由 `/home/deploy/learna/deploy/monitoring` 起，旧目录改名存档为 `/home/deploy/learna-s21.retired-20261210T0931Z`。以后重建监控栈用：

```bash
cd /home/deploy/learna && docker compose -p learna-monitoring \
  -f /home/deploy/learna/deploy/monitoring/compose.yml \
  -f "$HOME/.config/learna-monitoring/monitoring-logging.override.yml" \
  -f "$HOME/.config/learna-monitoring/grafana-loopback.override.yml" \
  --env-file "$HOME/.config/learna-monitoring/grafana.env" up -d
```

日志、回环两个覆盖文件和 `grafana.env` 一个都不能少（后者提供 `GRAFANA_ADMIN_PASSWORD`）。只改首屏而不想重建容器时，用 `PUT /api/org/preferences` 提交 `{"homeDashboardUID":"learna-overview"}` 即可让登录后直接落在该仪表盘，不必改 Compose。

仪表盘默认时间窗是 `now-6h`；产线多数时候没有业务流量，6 小时窗常常全是空的，看历史数据加 `?from=now-7d&to=now`。

`alerts.yml` 的阈值已获用户确认。服务器运维执行前须备份、准备回退并逐步验证；若无法安全回退、可能丢失数据或影响其他用途，则停下询问。Docker 整体重启时机由用户决定。

服务器 Grafana 通过 `~/.config/learna-monitoring/grafana-loopback.override.yml` 将 3200 限定在回环地址；基础 Compose 仍默认监听所有接口。**后续监控 Compose 操作必须同时显式带上日志和回环两个覆盖文件，否则可能再次暴露 Grafana**。访问时在客户端建立隧道：

```bash
ssh -N -L 127.0.0.1:3200:127.0.0.1:3200 deploy@192.0.2.10
```

然后访问 `http://127.0.0.1:3200` 并登录；若客户端 3200 已占用，可把前一个 `3200` 改为其他本地端口。隧道不替代 Grafana 鉴权。

管理员密码由操作者在服务器本地安全设置 `GRAFANA_ADMIN_PASSWORD`，不提交仓库、不放进命令历史或聊天记录。首次配置密码影响初次初始化；已有 Grafana 卷时仅更改环境变量不会自动更新旧密码。

此方案不安装 Alertmanager、不发消息，告警只在 Grafana 页面查看。Prometheus、Grafana 与业务同机：宿主机断网、断电、整机宕机或监控自身失败时，本机页面无法访问，也不能发出通知。

## 业务服务运行配置

`learna-runtime.override.yml` 固定十个 S21 业务镜像，并为这十个容器的 `json-file` 日志设置每文件 50 MB、最多 5 个文件；不修改 Docker 全局配置或其他容器。服务器生效副本在 `~/.config/learna-monitoring/learna-runtime.override.yml`。**后续对 learna 项目执行 Compose 时必须同时提供覆盖文件**，否则可能把服务恢复为旧镜像并移除轮换：

```bash
docker compose -p learna --project-directory /home/deploy/learna \
  -f /home/deploy/learna/docker-compose.yml \
  -f "$HOME/.config/learna-monitoring/learna-runtime.override.yml" \
  ps
```

更换版本时先构建并核对对应十个新标签，再显式设置 `S21_IMAGE_TAG`。恢复单服务前应确认数据库迁移兼容性；尤其 tutor 的新增表和字段不会随旧镜像回退，禁止直接以旧备份覆盖有新写入的生产库。

> **2026-11-24 起不要再对 learna 项目使用 `learna-runtime.override.yml`。** 业务容器已改由发布工作流从源码构建，这份副本把镜像钉在旧标签 `b3c8fc3`，带上它操作 Compose 会把服务退回旧镜像。文件留作回退参考。

未来产线工作流使用仓库内 `learna-logging.override.yml` 和 `infra-logging.override.yml`：配置业务容器日志（走 journald，见下一节）并保留 RabbitMQ 既有节点名与数据卷，**不固定镜像标签**，仍从发布时的源码构建。前置条件是服务器的 `~/.config/learna-monitoring/infra.env` 包含 `LEARNA_RABBITMQ_HOSTNAME` 和 `LEARNA_RABBITMQ_VOLUME`；缺失时工作流必须停止，不能重建空消息库。另一个前置条件是服务器已安装 `/etc/systemd/journald.conf.d/learna.conf`（来自仓库的 `journald-learna.conf`）；缺失时工作流同样在迁移前停止，不会切换日志驱动。该工作流修改只有随用户批准的版本合入 `main` 后才会生效；当前运行中的服务仍使用上述 S21 专用覆盖文件。

PostgreSQL 和 RabbitMQ 使用服务器 `~/.config/learna-monitoring/infra-logging.override.yml` 和 `infra.env` 设置轮换；RabbitMQ 节点名与原有数据卷必须同时保留。服务器 `/home/deploy/learna/docker-compose.override.yml` 是主机默认安全覆盖（未跟踪）：不显式传 `-f` 时 Compose 会自动加载；**显式指定 `-f` 会绕过默认覆盖**，必须再显式传入基础设施覆盖及其 `infra.env`。不要启动保留的旧回退容器来共享正在使用的数据库或消息队列数据卷。其他非本方案容器未由这些覆盖文件限制日志。测试数据库 5433 属 CI runner 使用范围，调整前须核对实际使用者和影响。

## 业务日志按时间保留（30 天）

十个业务容器的日志可能带业务标识，保留口径与其他受控数据一致：不超过 30 天。Docker 的 `json-file`、`local` 驱动只能按大小轮换，所以业务容器改走 journald，由 journald 按时间保留：

- `learna-logging.override.yml`：十个业务容器的日志驱动改为 `journald`，标签 `learna-{{.Name}}`。只影响这十个容器，不改 Docker 守护进程配置。
- `journald-learna.conf`：安装到 `/etc/systemd/journald.conf.d/learna.conf`。`MaxFileSec=1day`、`MaxRetentionSec=28day`，一条日志最晚在 29 天内被清理。**它对整台主机的 journal 生效，系统日志同样只留 28–29 天。**
- `scripts/check-prod-logging.mjs`（`pnpm test` 的第一步）守护以上两项，并要求发布工作流在切换驱动之前先确认服务器已安装保留策略。

服务器上的步骤属于生产变更，已做成向导 `deploy/monitoring/install-log-retention.sh`：先只读检查前提，说明影响并等你确认，再安装、验证。从你的电脑上运行：

```bash
scp deploy/monitoring/install-log-retention.sh deploy@192.0.2.10:/tmp/
ssh -t deploy@192.0.2.10 'bash /tmp/install-log-retention.sh'
```

向导分五个阶段：

1. 只读检查：systemd 与 journald 在运行、Docker 支持 journald 驱动、现有 journald 配置、日志占用与最早一条的时间、业务容器当前的驱动。有不满足的就停，不做改动。
2. 说明影响并等确认：安装后 28 天前的系统日志会被清理，无法恢复。
3. 安装 `journald-learna.conf` 到 `/etc/systemd/journald.conf.d/learna.conf` 并重启 journald。脚本靠 `scp` 单独送上服务器，策略内容只能内嵌，`pnpm test` 会核对两份逐字一致。
4. 验证生效配置，并用本机已有镜像起一个临时容器，确认这台机器的 Docker 能把日志写进 journald——发布时依赖这一点。
5. 给出后续步骤与回退命令。

向导已在一次性 Linux 环境自动应答完整走过一遍（GitHub runner，systemd 259、Docker 29），两个脚本都过了 shellcheck。

随下一次发布生效。只安装不发布没有副作用；只发布不安装时，发布工作流会在迁移之前停止。发布后核对：`docker compose … logs --tail=5 gateway` 有输出；`sudo journalctl CONTAINER_NAME=learna-gateway-1 -o cat --no-pager | tail -1` 是一行 JSON。

读日志的方式不变：`docker compose logs` 照常可用；要直接查 journal 时用 `journalctl CONTAINER_NAME=<容器名> -o cat`，输出就是原始 JSON 行。

PostgreSQL、RabbitMQ 和监控组件的日志不含业务数据，仍按大小轮换，没有改动。宿主机文件日志的样例 `deploy/logrotate-learna.conf` 也已对齐为每天轮转、最多 29 份。

2026-11-24 已随 `main`（`5fb6eb7`）发布生效：十个业务容器由发布工作流从源码构建并以 journald 运行。发布后核对，每个容器的 journal 里都有 pino 的 JSON 行，其余是 Nest 框架启动日志和容器启动时 `prisma migrate` 的输出，均为设计内的纯文本；`docker logs` 照常可用。

机制在一次性 Linux 环境实测过（`journald-retention.test.sh`，systemd 259、Docker 29，用缩短的时间单位）：换驱动后 `docker logs` 与 `journalctl` 都能读到原样的 JSON 行；条目在写入后 `MaxRetentionSec` 到 `MaxRetentionSec + MaxFileSec` 之间被清理，容器不再输出时也一样；8 秒内输出 12000 行没有被限流丢弃。本机 Docker Desktop 没有 systemd，重跑用 `gh workflow run ci.yml -f log_retention_probe=true --ref <分支>`（同一个任务也会把安装向导自动应答走一遍）。有一点没有单独验证：主机完全没有任何 journal 写入时轮转是否照常发生。服务器上 cron、sshd 等持续写入，实际不会出现。

## 发布流水线（main-gate）在服务器上的前提

2026-11-24 发布时逐项踩过，记录在此：

- 服务器 `/home/deploy/learna/.env` 必须含九个服务的 `*_DATABASE_URL`，且是 `localhost:5432` 形态：门禁栈和宿主机上的 `pnpm migrate` 都从这里读。容器用的是 compose 文件里的字面量地址，不受影响。当天补上了缺失的 `MATERIAL_DATABASE_URL`。
- 门禁库容器 `learna-gate-db` 每次测试前按当前初始化脚本重建，新增服务的角色靠这一步补齐。
- 依赖锁文件变化后，服务器上冷安装曾耗时 22 分钟；门禁与部署两个阶段的超时都是 60 分钟。
- 保留策略文件 `/etc/systemd/journald.conf.d/learna.conf` 必须先装，部署步骤在迁移之前检查。
- 不要在服务器上手工起与 compose 服务同端口的容器。当天手工起的 `learna-report` 占着 5175，compose 启动 `report` 失败后中止，排在最后的网关没有启动，约 5 分钟不通；已移除手工容器（镜像 `learna-report:bridge` 保留），用 compose 重建 `report`。
- 当天的发布工作流第 3 次重跑完整通过（01:51–02:02 UTC）。前两次分别停在门禁和部署：部署那次因 `report` 端口冲突中止后手工收尾。重跑会重建服务容器：镜像每次构建的 ID 都不同，compose 因此重建，**每次发布都是一次几秒到几十秒的重启**，不是空跑。
- 每次部署前会把产线库完整转储到 `/home/deploy/learna-backups/`。这是完整的业务数据：目录 `700`、文件 `600`，工作流只保留最近 30 天。2026-11-24 已把存量 15 份的权限收紧；保留期从下一次发布起由工作流执行（同日第二次发布，`main` `e00cf52`，已按此执行）。
