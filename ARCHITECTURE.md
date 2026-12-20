# CloudBookmark · 第一阶段架构提案

状态为待确认。本文是实现与验收依据的草案，尚无可部署程序。需求来源为《浏览器书签管理扩展设计.md》。独立实现书签管理体验，不接入订阅、支付、功能分级、遥测或强制云同步。

## 1. 部署边界与选型

建议用一台 NAS 上的 Docker Compose 运行三个长期服务。用户只需访问一个域名。Web 和扩展共用 API，数据库与文件对客户端不可见。

```mermaid
flowchart LR
  W[React 管理端] --> P[HTTPS 反向代理]
  E[Chrome / Edge MV3] --> P
  S[公开只读页 / RSS] --> P
  P --> A[Fastify API + 静态资源]
  A --> D[(PostgreSQL 业务表 / 搜索 / 任务)]
  A --> F[(data/objects 上传与归档)]
  D <--> J[Worker 任务调度与备份]
  J --> F
  J --> X[受限抓取与解析进程]
  X --> N[允许访问的公网资源]
  J --> B[(backups 独立卷)]
  B -. 可选复制 .-> R[WebDAV / S3 / 私有 Git]
  B --> T[恢复 CLI / 管理任务]
  T --> D
  T --> F
```

| 层 | 建议 | 选择理由与代价 |
|---|---|---|
| 客户端 | TypeScript、React、Vite、Tailwind，扩展用 WXT | 共用类型、编辑器、查询和预览组件。网页注入脚本独立构建，隔离宿主页样式 |
| API | Node.js LTS、Fastify、TypeBox、OpenAPI、Kysely 与 SQL 迁移 | 请求校验与 SDK 来自同一契约。递归查询、事务锁和索引使用原生 SQL |
| 数据 | PostgreSQL，GIN + tsvector，pg_trgm 辅助 URL 与模糊搜索 | 同一事务处理权限、变更和任务，少维护一个搜索服务。数据库常驻成本高于 SQLite |
| 异步 | 独立 Worker，共用服务镜像，PostgreSQL 持久任务表 | 无需 Redis。备份、解析、检查各有并发池，备份保留独立执行槽 |
| 文件 | 本地不可变对象，SHA-256 寻址，独立备份卷 | 按内容去重，历史快照共享大文件。需要定期校验和引用回收 |
| 归档 | HTTP 流式抓取、Readability、清洗后的离线 HTML、PDF.js，后续按需启用隔离 Chromium | 普通页面无需启动浏览器。登录墙、受限资源、动态页面可能只有部分正文 |

### 仓库规划

```text
CloudBookmark/
  apps/
    web/             管理、阅读、分享、设置
    extension/       popup、sidepanel、options、background、content
    api/             HTTP、鉴权、静态文件与流式下载
    worker/          抓取、索引、提醒、检查、备份、定时调度
    cli/             校验、离线恢复、管理员初始化
  packages/
    contracts/       请求响应、事件与备份版本定义
    sdk/             Web 和扩展客户端、分页与重试
    domain/          权限、合集树、书签、标签、批注、导入导出
    db/              迁移、事务、查询与任务租约
    search/          中英文分词、查询解析、索引重建
    archive/         网络出口策略、解析、清洗与对象管理
    backup/          快照、保留、远端适配器和恢复
    ui/              共用编辑、筛选与预览组件
  infra/             反代示例、健康检查与运维脚本
  tests/             集成、浏览器、故障注入、恢复演练与基准
  docs/              决策记录、OpenAPI、部署和恢复手册
  Dockerfile  docker-compose.yml  .env.example  pnpm-workspace.yaml
```

## 2. 数据模型与约束

单用户默认关闭注册并初始化个人空间。多用户沿用同一模型，每个账户有独立空间，可邀请成员访问指定合集。下表省略通用创建及更新时间。主键默认 UUID，时间使用 timestamptz，实体版本使用 bigint。空间内的外键同时包含 workspace_id 和目标 id，禁止跨空间引用。

| 表 | 核心列与约束 |
|---|---|
| users / workspaces / memberships | users(email_norm 唯一, password_hash, status)；workspaces(owner_id, name, revision)；memberships(workspace_id, user_id, role) 联合唯一，角色 owner/admin/member |
| sessions / personal_tokens | user_id, secret_hash, expires_at, revoked_at；会话带 family_id，PAT 带名称、空间、scopes、last_used_at。明文 PAT 仅签发时返回 |
| collection_groups / collections | 分组含 name, rank；合集含 parent_id 可空, group_id, title, icon, cover_object_id, rank, version, trashed_at。仅根合集指定分组，索引 (workspace_id,parent_id,rank,id) |
| bookmarks | collection_id 可空, creator_id, url, normalized_url, title, summary, note, kind, cover_object_id, rank, trashed_at, version。索引 (workspace_id,normalized_url) 非唯一及 (workspace_id,collection_id,created_at,id) |
| tags / bookmark_tags | tags(name, name_norm) 空间内规范名唯一；关联表 (bookmark_id,tag_id) 唯一，反向索引 (tag_id,bookmark_id) |
| highlights / annotations | bookmark_id, author_id, exact, prefix, suffix, start_offset, end_offset, color, page_url；批注含 highlight_id, author_id, body, version |
| objects / attachments | digest, size, mime, storage_key, verified_at；附件关联 bookmark_id, object_id, original_name, purpose。物理路径由服务生成 |
| archives / link_checks | 归档含 bookmark_id, source_url, status, html_object_id, text_object_id, metadata, captured_at, error；检查含 bookmark_id, status_code, outcome, checked_at, failures, next_check_at |
| reminders | bookmark_id, user_id, due_at, state, delivered_at；待触发部分索引 (due_at)，通知投递按提醒与计划时间去重 |
| grants / shares | collection_id, user_id, permission；分享含 token_hash, expires_at, revoked_at, include_children, field_mask。公开访问仅只读 |
| search_documents | bookmark_id, source_version, tokens tsvector, url_norm, domain, indexed_at。tokens 用 GIN，域名与时间用 B-tree，URL 用 trigram |
| jobs / idempotency | kind, scope, dedupe_key, payload, run_after, lease_until, attempts, status, error；幂等记录按用户、路由、请求键唯一，记录请求摘要及响应 |
| backup_state / backup_runs | 空间目标版本、首次脏时间、计划时间、已发布版本；运行记录含 generation, revision, manifest_hash, local_state, remote_state, finished_at, error |
| audit_events | actor_id, workspace_id, action, entity_id, revision, occurred_at。记录敏感操作，日志不含正文与凭据 |

**层级与权限。** 合集移动在事务中锁定空间树，递归检查祖先，禁止成环。按相邻 rank 插入，间距不足时局部重排。全部、未分类、回收站均为查询，未分类由 collection_id 为空表示。回收合集记录删除批次，恢复时保留此前单独删除的书签。原父级消失时恢复到根或未分类。移动需同时拥有来源和目标写权限。成员权限向下继承，搜索、计数、附件、导出与分享都要走同一权限过滤。跨权限范围移动前提示可见性变化。

**搜索。** 入库与查询共用版本化分词器，中文用 Jieba 词典并补充短词切分，英文小写分词，标题和标签权重最高，其次 URL、笔记、批注、摘要、归档与 PDF。单字查询保留汉字单字索引。解析示例 `tag:设计 collection:"工作/资料" domain:example.org after:2026-01-01 before:2027-01-01 离线阅读`，时间按用户时区左闭右开。组合筛选支持类型、无标签、批注、提醒、重复及失效。写入时同步更新基础字段，正文后台补齐，旧任务不得覆盖新版本。重建索引采用新表校验后切换。建议基准为四核、8 GB、SSD、十万书签、五并发、热缓存首屏 50 条，常用查询 API P95 目标 150 ms 内，另外报告冷启动与长 PDF 表现，尚未实测。

## 3. 实时备份与容灾

**恢复承诺以已发布版本为准。** 默认静默 2 秒后运行，持续写入时最多等待 30 秒即调度。排队、复制与写盘另耗时间。数据库卷在发布前完全丢失时，最近变更可能丢失。若要求每次保存返回成功就能承受主卷损毁，需要增加同步异盘日志与文件持久化，写入延迟会增加。

```mermaid
sequenceDiagram
  participant A as API 或后台任务
  participant D as PostgreSQL
  participant W as 备份 Worker
  participant B as 独立备份卷
  A->>D: 同一事务提交业务变更、空间版本递增、更新待备份状态
  W->>D: 到期领取租约，读取一致性快照 V
  W->>B: 复制缺失对象并核验大小和摘要
  W->>B: 临时目录写 JSON、HTML、manifest 并刷盘
  W->>B: 发布不可变版本，再原子替换 CURRENT
  W->>D: 记录 V 成功，若目标版本更高则继续
  W-->>B: 历史保留、完整性巡检、可选远端复制
```

1. 所有写入口共用事务封装，包括批量导入、归档完成、标签合并和批注。每次事务更新空间版本行，串行分配版本，避免用自增序号推断提交顺序。任务领取使用短事务与 SKIP LOCKED，超时可续租或重领。发布时检查租约和当前版本，阻止旧任务倒退指针。
2. 每空间单写者使用 [PostgreSQL Repeatable Read](https://www.postgresql.org/docs/current/transaction-iso.html) 读取同一快照中的版本、关系与对象清单，流式导出后结束事务。导出时固定对象引用，回收器跳过正在备份的对象。原文件须先落盘再提交数据库引用。
3. 目录为 `/backups/realtime/<space>/versions/<generation>/`，含 library.json、bookmarks.html、manifest.json。共享二进制存入 `/backups/objects/<前缀>/<摘要>`。JSON 带 schemaVersion、空间版本、成员标识、分组与树、排序、回收记录、所有书签字段、标签映射、批注及定位、提醒、权限、归档和对象清单。HTML 按树递归转义输出活动书签，供浏览器导入。附件和归档完整恢复需要对象目录，HTML 只能恢复浏览器支持的字段。
4. 每个文件同卷临时写入、fsync、rename，再同步目录。清单列出数量、版本、时间、文件大小和 SHA-256。校验通过后原子替换 CURRENT 指针文件。读取者只读一次指针并锁定该代，避免取到不同版本的 JSON 和 HTML。另提供固定路径 latest.json 与 latest.html 各自原子刷新，跨文件恢复始终以 CURRENT 为准。NAS 挂载须实测重命名与断电语义。
5. 首次部署、成员或账号变化时另存实例目录及空间映射。全站恢复点用实例清单引用所有空间已发布代，成员变动时校验映射一致后发布。各空间独立取快照，不承诺全站同一时刻。排除密码、令牌、分享密钥与远端凭据。灾后管理员重新绑定身份并重发访问授权，默认禁用原分享与协作权限，防止误授权。
6. 默认保留最近 20 代、48 个小时点和 30 个日点，可配置。每次清理保护当前版、实例清单、恢复前快照、正在复制和恢复的版本。先清理过期清单，再标记扫描所有仍被引用的对象，宽限期后回收。低空间、权限错误、摘要不符时保留上次有效版本并告警。明文目录仅服务账户可读写，建议独立磁盘、文件系统快照和加密异地副本。
7. 远端默认关闭。WebDAV、S3 先传对象和不可变代，再传清单与最新指针，失败单独退避重试。私有 Git 按代提交并推送，适合小库，大附件建议对象存储。设置页分别显示本地与远端时间、版本差、待处理量、耗时、最近错误及重试按钮。远端失败不阻断本地发布。
8. SIGTERM 先停止入口写入，等待在途事务结束，Worker 跳过防抖刷新待发布版本，超时保留脏状态。启动时对照 CURRENT、清单与数据库版本补跑，清理未发布临时文件。健康检查区分进程存活、可接流量、备份滞后三种状态。

### 恢复操作设计

- Web 管理员在设置中选择版本，预检格式、对象、权限和可用空间，显示增删差异。重新认证确认后暂停目标空间写入和任务，保存恢复前版本。导入暂存表并校验外键、数量、树环与摘要，通过后事务切换，分配更高版本、撤销旧任务、重建索引并发布新镜像。失败时保留原库，切换后可回到恢复前版本。
- 空机灾备拟提供 `cloudbookmark restore --from /backups --generation latest --dry-run`，通过后在空数据卷用 `--apply` 导入。检查清单兼容性、复制并校验所有对象、恢复实例与空间、重建索引、重新绑定管理员。备份卷先只读挂载，恢复验证后再开启写入。当前代损坏时列出最近完整代并明确预计损失，禁止静默跳过文件。
- 演练从全新卷恢复，比较规范化 JSON、树结构、排序、回收站、批注锚点、附件与离线页面摘要，并实际搜索 PDF。分别测试连续写入、磁盘写满、发布前后强杀、数据库卷清空、远端断线与历史版本损坏。记录实际恢复耗时和版本差。

## 4. 用户流程与客户端

- 管理端左侧显示系统视图、分组合集树、标签与筛选，中央展示结果，右侧按需打开预览和编辑。支持列表、网格、标题、瀑布流，记住封面、标题、摘要、笔记、标签、域名和时间的显示偏好。支持浅色、深色、跟随系统。拖拽有键盘移动替代。多选操作显示受影响数量，批量移动、增删标签、移入回收站、恢复和导出。
- 标签规范化后合并关联并去重，批量删标签保留书签。重复检测保留有意义的查询参数，按规范 URL 分组，合并前预览笔记、标签、批注和归档差异，来源移入回收站。死链按手动或定时检查，区分 404、超时、权限限制与限流，多次复查后才建议修复或清理。提醒持久化到站内，浏览器授权后可发通知。
- 归档先保存链接，再排队抓取标题、摘要、封面、正文及可离线资源。用户编辑优先，保留历史成功版本。失败展示原因与重试。PDF 提取文本，扫描件无文字层时标注不可检索。图片、PDF、音视频走受权流式预览，嵌入视频按需加载并限制来源。办公文档支持上传与下载。离线 HTML 去脚本、表单、外部请求和活动内容，以隔离来源和 sandbox 展示。
- 导入先识别 Netscape HTML、Raindrop CSV、通用 CSV 或 JSON，预览字段映射、重复策略及错误行，再按批次执行。导出支持全部、指定合集含子树或选中项，格式为 HTML、CSV、TXT、JSON。CSV 提供电子表格公式转义。公开只读链接及 RSS 默认隐藏笔记、批注、源文件和私人身份，允许撤销与过期。
- 扩展首次配置服务器并检测连接，可登录或使用限定 PAT。点击图标打开迷你窗口并快速保存当前 HTTP(S) 页，再改标题、摘要、标签与合集；已有同址条目展示可编辑结果，允许另存。完整模式浏览搜索，侧栏共用阅读器。按 [Chrome](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) 和 [Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/sidebar) 的侧栏交互要求由用户点击打开，不支持时回退到完整窗口。
- 保存整个窗口时预览可保存页与跳过原因，保留顺序和批次，支持按批次重新打开。右键处理页面、链接、图片、选区，commands 支持可改快捷键，地址栏关键词建议为 cb。后台用 IndexedDB 保存按服务器和账户隔离的离线操作，幂等键防重，alarms 唤醒重试。401 暂停等待登录，409 显示冲突，切换账号不转发旧队列。
- 选区浮层提供多色标记和文字批注。按站点授权注入，用正文位置和引文上下文双重定位。重访先验证原偏移，再匹配引文和前后文，歧义保留为待定位，支持手工重新绑定。浏览器内部页、禁止注入页或未授权站点明确提示限制。页面脚本无法直接取得令牌。
- AI 模块默认关闭。用户明确配置后才向指定兼容服务提交选定字段，提供标签与合集建议或将自然语言转换为受限查询，服务不可用时保留普通搜索。

## 5. REST 契约草案

统一前缀 `/api/v1`。空间资源以下用 `W` 表示 `/workspaces/{wid}`。列表返回 items、nextCursor，稳定排序加 id。写操作支持 Idempotency-Key，编辑用 If-Match 检测版本冲突，异步返回 202 和 jobId。错误返回 code、message、requestId 与可选字段错误。生产文档由契约生成，并附 PAT、分页、重试示例。

| 范围 | 方法与路径 | 关键行为 |
|---|---|---|
| 身份 | POST /auth/{register,login,refresh,logout}，GET /me，GET/POST /tokens，DELETE /tokens/{id} | 注册开关、轮换、撤销与权限范围 |
| 空间 | GET/POST /workspaces，GET/PATCH W，GET/POST W/members，DELETE W/members/{id} | 成员及偏好管理 |
| 合集 | GET/POST W/groups 与 W/collections，PATCH/DELETE W/collections/{id}，POST W/collections/{id}/{move,restore} | 树、图标封面、排序、软删和恢复 |
| 书签 | GET/POST W/bookmarks，GET/PATCH/DELETE W/bookmarks/{id}，POST W/bookmarks/batch | URL、标题、合集、标签、提醒、批量操作与逐项结果 |
| 标签 | GET/POST W/tags，PATCH W/tags/{id}，POST W/tags/{merge,batch-delete} | 合并目标与来源列表 |
| 检索 | GET W/search，GET W/facets | q、filters、sort、cursor、limit、命中片段与分面计数 |
| 批注 | GET/POST W/bookmarks/{id}/highlights，PATCH/DELETE W/highlights/{id}，POST W/highlights/{id}/annotations，PATCH/DELETE W/annotations/{id} | 选区锚点、颜色、文字 |
| 文件与归档 | POST W/files，GET W/files/{id}，GET/POST W/bookmarks/{id}/archives，GET W/archives/{id}/preview | multipart、Range、历史与重试 |
| 维护 | POST W/checks，GET W/checks/results，POST W/duplicates/merge，GET/POST W/reminders，PATCH/DELETE W/reminders/{id} | 定时与手动扫描、提醒确认 |
| 迁移 | POST W/imports/preview，POST W/imports，POST W/exports，GET W/jobs/{id} | 预览、进度、授权下载 |
| 分享 | POST W/collections/{id}/shares，DELETE W/shares/{id}，PUT/DELETE W/collections/{id}/grants/{userId}，GET /public/{token} 与 /public/{token}/rss | 公开字段白名单与协作权限 |
| 备份 | GET W/backups/status，GET W/backups/versions，POST W/backups/run，POST W/restores/preview，POST W/restores | 管理员限定，恢复绑定预检版本和短期确认凭据 |
| 运维 | GET /health/live，GET /health/ready，GET /version | 无敏感信息的状态和扩展兼容版本 |

例如扩展离线补交 `POST W/bookmarks`，请求体形如 `{"url":"https://example.org/","title":"示例","collectionId":null,"tags":["阅读"]}`。首次返回 201、id、version 和 archiveStatus，再次提交同键同内容返回原结果，同键不同内容返回 409。异步归档失败仍保留已保存的书签。

## 6. 部署与安全边界

计划交付多阶段 Dockerfile 和 Compose。完成环境配置后用 `docker compose up -d` 启动。API 执行受锁迁移，Worker 等待数据库和迁移就绪。仅 API 映射本地端口，数据库只接内部网络。代理负责 TLS、上传限制、超时和 Range，提供 Nginx、Caddy、Traefik 三套示例。运行卷拆为 ./data/postgres 与 ./data/objects，备份目录 ./backups 独立挂载到 Worker，API 经任务读取状态及申请恢复。解析子进程不得继承备份、数据库或代理密钥。生产强化时将解析器拆入无挂载的隔离容器。

| 环境变量示意 | 默认策略 |
|---|---|
| PUBLIC_URL、PORT、CORS_ORIGINS、DATABASE_URL、JWT_SECRET_FILE | 同源优先，外部地址与密钥显式设置，拒绝示例密钥 |
| MULTI_USER、ALLOW_REGISTRATION、ACCESS_TTL、REFRESH_TTL | 单用户、关闭注册，建议访问令牌 15 分钟，刷新会话 30 天 |
| BACKUP_DEBOUNCE_MS、BACKUP_MAX_WAIT_MS、KEEP_RECENT、KEEP_HOURLY、KEEP_DAILY | 2000、30000、20、48、30 |
| BACKUP_REMOTE、WEBDAV_URL、S3_ENDPOINT、S3_BUCKET、GIT_REMOTE | 默认关闭，凭据通过只读 secret 文件提供 |
| UPLOAD_MAX_BYTES、FETCH_PROXY、FETCH_TIMEOUT_MS、FETCH_MAX_BYTES | 上传上限由管理员按磁盘设置，默认流式且无产品配额。抓取独立配置 HTTP/SOCKS 代理、超时与响应大小 |
| AI_BASE_URL、AI_MODEL、AI_KEY_FILE | 未配置时关闭 |

- 密码采用 [OWASP 推荐的 Argon2id](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)，按部署机器校准。短期 JWT 校验签发者、受众与有效期，随机刷新令牌存哈希、逐次轮换，重用时撤销整组。Web 用 HttpOnly、Secure、SameSite Cookie 并校验 Origin 和 CSRF，扩展后台独立持有凭证。登录限速，PAT 最小权限，访问日志隐藏 URL 查询、分享令牌、密钥与用户内容。
- 按 [OWASP SSRF 防护指南](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) 统一抓取、封面、子资源、跳转和死链检查出口。只允许 HTTP(S)，拒绝嵌入凭据，检查所有 A/AAAA 地址、IPv4 映射地址与保留网段，禁止内网、环回、链路本地及元数据入口。连接固定已验证地址并校验 TLS 主机名，逐跳重验。代理必须执行等价限制，否则禁用该抓取路径。可收藏内网链接，默认不由服务端抓取。
- 上传同时检查后缀、声明类型、文件特征和容器结构。限制解压资源，禁止用户路径拼接，活动格式强制下载，预览禁嗅探。定时校验对象，健康与任务日志用结构化 JSON。备份目录不挂到静态服务器。

## 7. 实施顺序与验收门槛

| 里程碑 | 交付 | 可复核的验收 |
|---|---|---|
| M1 · MVP | 工作区、迁移、单用户认证、合集树、标签、回收站、列表与网格、基础搜索、HTML 导入导出、扩展快速保存、事务内变更记录 | 空库初始化，Chrome 和 Edge 分别保存一页，在 Web 找到、移动、软删并恢复；嵌套书签导入导出往返；覆盖越权、成环与重复提交 |
| M2 · 备份与归档 | 双格式镜像、历史、状态与 Web/CLI 恢复、上传、正文与 PDF、全文搜索 | 新卷恢复与故障演练全部通过；原站离线仍能阅读并检索；报告备份延迟与搜索基准。通过前不建议迁移唯一书签库 |
| M3 · 完整管理端 | 其余视图、字段偏好、主题、批量操作、提醒、重复死链、全部导入导出、多用户协作、分享、RSS、PAT、远端备份与可选 AI | 权限矩阵覆盖搜索和附件，撤销分享立即生效；验证三种远端恢复、常见导出样本、定时任务幂等与关闭 AI 的全流程 |
| M4 · 扩展完善 | 完整弹窗、侧栏、窗口存取、右键、快捷键、地址栏、多色高亮、离线队列、选项及打包 | Chrome 与 Edge 分别加载安装包；断网重启再连无重复；动态页面重访定位、权限拒绝、账号切换与版本升级实测 |
| M5 · 生产部署 | 从 M1 的开发 Compose 收敛到生产镜像、解析隔离、代理模板、健康检查、优雅退出、运维手册与升级回退 | 空机启动、HTTPS、NAS 卷语义验证、SIGTERM 刷盘、备份卷单独恢复、迁移失败回退、性能及资源占用报告 |

每阶段提供自动化测试、人工验证记录、已知限制和可运行产物。单元测试覆盖 URL 规范化、查询解析、权限与锚点。集成测试连接真实 PostgreSQL 和临时独立卷。浏览器自动化覆盖管理端和扩展，双浏览器手工核对系统级交互。发布到外部仓库、商店或实际 NAS 另按授权执行。

## 8. 进入开发前的决定

建议按上述路线进入 M1。默认一个书签属于一个合集，可有多个标签，同一 URL 可另存。单用户起步，搜索和队列先用 PostgreSQL。默认接受异步备份的短暂丢失窗口，已发布版本包含文件与归档，身份凭据需重新签发。若必须达到主盘瞬时损毁也不丢任何已确认写入，应在 M1 设计写入协议时就选择同步异盘模式。

