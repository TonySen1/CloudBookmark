# NAS 部署与生产容灾手册

本手册面向把 CloudBookmark 长期运行在 NAS（群晖、威联通或普通 Linux 主机）上的场景：Compose 运行 `db`、`app`、`worker` 三个服务，只有 `app` 通过反向代理对外提供 HTTPS，`db` 与 `worker` 不暴露端口。文中命令以 NAS 的 SSH 终端（bash）为例；示例域名、路径、证书均为占位符，请按实际环境替换。

> 状态说明：独立 Worker、健康检查、恢复 CLI、空库灾备演练与 Compose/代理模板已在本机 Docker 环境完成自动化验证；**真实 NAS 硬件、NAS 文件系统语义（如 NFS/SMB 挂载上的 rename/fsync）、真实公网域名与 TLS 证书尚未实测**。首次上线前请按第 8 节逐项核对。

## 1. 目录与卷

在 NAS 上选一个有足够空间的目录（例如 `/volume1/docker/cloudbookmark`）放置项目，并准备两个互不依赖的位置：

| 位置 | 用途 | 说明 |
|---|---|---|
| Docker 命名卷 `cloudbookmark_pgdata`（Compose 默认） | PostgreSQL 数据 | 由 Compose 管理，**不要删除卷**，不要执行 `docker compose down -v`。 |
| `.env` 的 `BACKUP_PATH`（建议独立共享文件夹/磁盘，例如 `/volume1/cloudbookmark-backups`） | 实时备份（`realtime/`） | 挂载到 `app` 与 `worker` 的 `/backups`。备份为明文，须限制权限并另做异盘/异地副本。 |

- 容器以 `node` 用户（UID 1000）运行，`BACKUP_PATH` 需要该用户可写。NAS 上可先 `chown -R 1000:1000 /volume1/cloudbookmark-backups`，或在共享文件夹权限中授予对应用户读写。
- 备份目录建议放在独立存储池或会被 NAS 快照/同步任务单独保护的位置；只备份 Postgres 卷而不同时备份 `backups` 目录，不算完整容灾。

## 2. 配置 `.env`

从 `.env.example` 复制并填写（不要把真实 `.env` 提交到版本库）：

```bash
cp .env.example .env
openssl rand -hex 32  # DB_PASSWORD
openssl rand -hex 32  # JWT_SECRET
```

- `DB_PASSWORD`、`JWT_SECRET`：分别填写两次独立生成的随机值，`JWT_SECRET` 至少 32 字符。
- `PORT`：宿主机回环发布端口，默认 `13789`。
- `PUBLIC_HOST`：通过反向代理域名访问时填写域名（仅主机名，不带协议/端口）。未填写时带域名的 API 请求会被拒绝（403 Host 未授权）。
- `BACKUP_PATH`：宿主机备份目录，挂载到 app 与 worker。
- `BACKUP_DEBOUNCE_MS`、`KEEP_RECENT`、`KEEP_HOURLY`、`KEEP_DAILY`：备份防抖与保留策略，默认 `2000`、`20`、`48`、`30`。
- `ARCHIVE_ENABLED`：是否由 Worker 自动处理网页归档与 PDF 文本提取。`ARCHIVE_DOH` 默认留空；开启前请阅读 README 中关于 Google 加密 DNS 与隐私的说明，不要对正式库随意启用。

## 3. 启动与健康检查

```bash
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
```

预期：

- `db`、`app`、`worker` 均为 `running` 且带健康检查的服务为 `healthy`。
- `app` 只绑定 `127.0.0.1:13789`；`worker` 不发布任何端口。
- `app` 设置 `WORKER_ENABLED=false`，后台备份与归档只在独立的 `worker` 容器中运行；二者通过 PostgreSQL 咨询锁（advisory lock）选出唯一的活动 Worker，多启动的 Worker 只会处于待命并记录 `worker standby`，不会并发写备份。
- `app` 与 `worker` 启动时都会执行幂等的数据库迁移，迁移用事务级咨询锁串行化，避免并发建表冲突。
- `worker` 的健康检查读取容器内 `/tmp/cloudbookmark-worker.heartbeat`（每 5 秒刷新，超过 30 秒视为不健康）。

健康检查接口：

| 路径 | 含义 |
|---|---|
| `GET /health/live` | 进程存活，不访问数据库。 |
| `GET /health/ready` | 数据库可用时返回 200 `{ok:true}`，否则 503 `{ok:false}`。 |
| `GET /health` | 兼容旧探针，检查数据库后可返回 `{ok:true}`；容器 HEALTHCHECK 使用它。 |

验证：

```bash
curl -fsS http://127.0.0.1:13789/health/live
curl -fsS http://127.0.0.1:13789/health/ready
docker compose logs --tail=50 worker
```

首次访问通过反向代理域名打开管理端，由第一个访问者创建管理员账户（密码至少 10 位）；初始化后不要公开分享地址。

## 4. 反向代理与 HTTPS

`infra/` 提供 Nginx、Caddy、Traefik 三套模板，详见 `infra/README.md`。要点：

- 只代理 `app`（同网络用 `http://app:3789`，宿主机用 `http://127.0.0.1:13789`），不要暴露 `db` 或 `worker`。
- 保留原始 `Host` 并设置 `X-Forwarded-Proto`；`.env` 的 `PUBLIC_HOST` 必须与实际域名一致。
- 配置 TLS 证书；浏览器扩展只接受 HTTPS 根地址（本机 `http://127.0.0.1:13789` 除外）。
- 反向代理请求体上限不低于 40 MiB（应用请求上限 32 MiB，附件经 base64 上传约 31 MiB）。
- 不要在反向代理或静态文件服务上暴露 `/backups` 或 PostgreSQL 端口 `5432`。

## 5. 备份、校验与异盘副本

- Worker 在书签库变更后按防抖策略发布不可变快照到 `BACKUP_PATH/realtime/versions/<代>/`（`library.json`、`bookmarks.html`、`manifest.json`）；`CURRENT` 指向当前已发布代，`latest.json`/`latest.html` 为固定路径副本，`objects/` 存放按 SHA-256 去重的附件二进制。
- 手工立即备份、历史恢复仍由管理端「备份与恢复」或 API 触发，Worker 是日常自动备份与归档的执行者；手动备份与 Worker 发布之间用事务级咨询锁互斥。
- 校验当前版本（只读预检，不写入）：

```bash
docker compose exec -T app node --import tsx scripts/restore.ts
```

输出为一行 JSON 摘要（`mode`、`id`、`revision`、`bookmarks`、`highlights`、`annotations` 等，`applied:false`）。它读取 `CURRENT` 并完整校验清单哈希、书签网址和附件摘要；**默认是预检，只有加 `--apply` 才会执行恢复**。

- 定期把整个 `BACKUP_PATH`（包含 `CURRENT`、`versions` 与 `objects`）复制到另一块磁盘或 NAS 远端；只复制 `latest.json` 会得到没有附件的半份恢复。备份含书签、笔记、归档正文与批注，均为明文，请用加密卷或受控权限保护。

## 6. 停机和优雅退出

- `docker compose stop`（或 `docker compose down`，**不带 `-v`**）：Compose 给容器 90 秒宽限。Worker 收到 SIGTERM 后停止领取新任务，等待在途备份/归档完成，并把尚未发布的脏数据立即写入磁盘；API 同时等待在途批量任务并关闭连接池。
- 如果超时被强杀，数据库中的 `dirty_since` 会保留，下次 Worker 启动后按 `backup_due`/脏状态补发快照；不会自动丢数据，但可能缺少强杀前最后一段时间的已发布快照。
- 升级或维护前建议先在管理端点「立即备份」或确认备份状态 `revision == backed_up`、`backup_error` 为空。

## 7. 空库/新卷灾备恢复（换新 NAS 或数据卷丢失）

前提：已有完整备份目录（至少包含 `CURRENT`、`versions/`、`objects/`），并把它挂载或复制到新环境的 `BACKUP_PATH`。

1. 只启动数据库（空数据卷，或全新 NAS）：

   ```bash
   docker compose up -d --wait db
   ```

2. 在新卷上先预检选定版本（默认读 `CURRENT`；如 `CURRENT` 或当前代损坏，命令会失败并列出一份最近完整版本清单、修订号与预计落后的变更数，**不会静默回退**，需显式传入版本目录名）：

   ```bash
   docker compose run --rm --no-deps -T app node --import tsx scripts/restore.ts
   # 如清单显示有可用旧代，可显式指定：
   docker compose run --rm --no-deps -T app node --import tsx scripts/restore.ts <版本目录名>
   ```

3. 确认预检摘要无误后，在**空库**上执行恢复并创建新管理员（密码至少 10 位；旧会话不会恢复，恢复后需要重新登录）：

   ```bash
   docker compose run --rm --no-deps -T \
     -e RESTORE_ADMIN_USER=admin \
     -e RESTORE_ADMIN_PASSWORD='至少十位的强密码' \
     app node --import tsx scripts/restore.ts <版本目录名> --apply
   ```
   恢复在一个事务内完成：校验清单与全部附件摘要 → 导入合集、书签、标签、文档正文、附件二进制、高亮与批注、提醒 → 绑定管理员账号 → 分配更高 revision → 发布并校验新的已发布代。失败会整体回滚，不会留下半份书签库。命令不允许在已有管理员的库上走空库分支（会提示使用普通恢复）。

4. 启动全部服务并核对：

   ```bash
   docker compose up -d --wait
   docker compose ps
   curl -fsS http://127.0.0.1:13789/health/ready
   ```

   登录新管理员，核对书签数量、合集层级、回收站、附件下载与管理端搜索（含归档正文与批注），并在「备份与恢复」确认 `revision == backed_up`。

5. 若目标库已经初始化过（日常误删恢复），不要用空库流程：在管理端「备份与恢复」选择历史版本并输入管理员密码（会先自动保存恢复前快照），或用 `scripts/restore.ts <版本目录名> --apply` 走普通恢复分支（会先保存恢复前快照，且 `RESTORE_ADMIN_*` 不会生效）。

> 注意：恢复后旧管理员的密码不保留，必须使用 `RESTORE_ADMIN_*` 提供的新凭据；原备份目录中的历史版本不会被删除，恢复会追加新代。

## 8. 首次 NAS 上线核对与未验证项

上线前逐项确认：

- [ ] `docker compose config --quiet` 通过，`.env` 不含示例密钥，文件权限仅管理员可读。
- [ ] `docker compose ps` 中 db/app/worker 均为 healthy；`curl /health/live` 与 `/health/ready` 正常。
- [ ] `docker compose logs worker` 无持续错误，且未出现双活动 Worker（另一实例应打印 `worker standby`）。
- [ ] 后台备份：在测试库或初始化后保存一条书签，确认数秒内出现新快照且 `revision == backed_up`、`backup_error` 为空。
- [ ] 优雅退出：在有待发布变更时执行 `docker compose stop worker`，确认退出前已发布快照；再 `docker compose start worker` 恢复。
- [ ] 反向代理：`PUBLIC_HOST` 与域名一致，HTTPS 证书有效，浏览器登录与扩展保存正常；直接访问 IP/未授权 Host 的 API 返回 403。
- [ ] 备份目录在独立磁盘/共享文件夹，并配置了异盘或异地副本；演练从副本恢复到空库。
- [ ] 空库恢复演练：按第 7 节在临时新库/新卷验证，核对书签、合集、附件、批注、提醒、搜索和登录。
- [ ] 清点未在本机验证的项目：真实 NAS 文件系统的 `fsync`/rename 语义与 NAS 自动休眠下的 90 秒停机窗口、真实公网域名与证书自动续期、NAS 上的磁盘写满与断电场景、超长时间归档抓取的代理超时、真实浏览器扩展在公网 HTTPS 下的完整流程。

## 9. 升级与回退

```bash
# 升级前：确认备份已发布，并给当前镜像打标签以便回退
docker compose ps
docker compose exec -T app node --import tsx scripts/restore.ts
docker tag cloudbookmark-app:latest cloudbookmark-app:rollback-$(date +%Y%m%d)
docker compose build app worker
docker compose up -d --wait
```

- 迁移（`packages/db/00*.sql`）是幂等的 `CREATE ... IF NOT EXISTS` / `ALTER ... ADD COLUMN IF NOT EXISTS`，app 与 worker 启动时自动执行；升级前仍应先完成备份校验。
- 回退代码：切回上一个已检查的源码版本/镜像标签后 `docker compose up -d --wait`。若新版本已写入不兼容的表结构或数据，回退程序前需先在管理端或 CLI 用升级前的备份恢复；数据库卷本身在未执行破坏性操作时不会被迁移删除。
- 不要通过删除 `pgdata` 卷或执行 `docker compose down -v` 来「重置」问题；需要重置时也必须保留 `BACKUP_PATH` 并在恢复后核对。
