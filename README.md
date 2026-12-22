<div align="center">

# CloudBookmark

中文 | [English](README.en.md)

自托管的单用户中文书签库（**v0.6.2**），支持全文归档、网页划线批注、实时备份与灾备恢复、TOTP 两步验证，以及 Chrome / Edge 扩展。

架构设计见 [ARCHITECTURE.md](ARCHITECTURE.md) · NAS 部署见 [docs/nas-deploy.md](docs/nas-deploy.md) · 反代模板见 [infra/README.md](infra/README.md)

<p align="center">
  <a href="https://github.com/TonySen1/CloudBookmark/stargazers"><img src="https://img.shields.io/github/stars/TonySen1/CloudBookmark?style=flat&cacheSeconds=1800&label=Stars&color=cfffcf&labelColor=15181e" alt="Stars"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/pulls?q=is%3Amerged"><img src="https://img.shields.io/github/issues-search?query=repo%3ATonySen1%2FCloudBookmark%20is%3Apr%20is%3Amerged&style=flat&cacheSeconds=1800&label=Merged%20PRs&color=cfffcf&labelColor=15181e" alt="Merged PRs"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/network/members"><img src="https://img.shields.io/github/forks/TonySen1/CloudBookmark?style=flat&cacheSeconds=1800&label=Forks&color=cfffcf&labelColor=15181e" alt="Forks"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/graphs/contributors"><img src="https://img.shields.io/github/contributors/TonySen1/CloudBookmark?style=flat&cacheSeconds=1800&label=Contributors&color=cfffcf&labelColor=15181e" alt="Contributors"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/releases"><img src="https://img.shields.io/github/downloads/TonySen1/CloudBookmark/total?style=flat&cacheSeconds=1800&label=Downloads&color=cfffcf&labelColor=15181e" alt="Downloads"></a>
  <a href="https://hub.docker.com/r/notfazess/cloudbookmark"><img src="https://img.shields.io/docker/pulls/notfazess/cloudbookmark?style=flat&cacheSeconds=1800&label=Docker%20Pulls&color=cfffcf&labelColor=15181e" alt="Docker Pulls"></a>
</p>

</div>

## 界面预览

<p align="center">
  <img src="docs/images/web-preview.png" alt="CloudBookmark 网页端视图" width="100%">
</p>
<p align="center"><sub>网页端视图（深色墨绿主题 · 列表模式）</sub></p>

<p align="center">
  <img src="docs/images/extension-preview.png" alt="CloudBookmark 浏览器扩展弹窗视图" width="640">
</p>
<p align="center"><sub>Chrome / Edge 扩展弹窗视图（支持一键收藏与侧栏折叠）</sub></p>

## 核心功能

- **书签管理**：嵌套合集、标签、多选批量操作、拖拽排序与移动、右键菜单、回收站、重复合并、手动死链检查、到期提醒。
- **视图与主题**：列表 / 网格 / 分栏三视图，下拉字段筛选与排序，浅色 / 深色 / 跟随系统三态主题（统一墨绿深青配色）。
- **归档与检索**：离线正文提取与 PDF 文本检索（PostgreSQL + `pg_trgm`）、附件上传（≤ 23 MiB，支持 PDF / 图片 / MP4 / MP3）。
- **高亮与批注**：归档正文与原网页四色高亮、文字批注、上下文锚点自动重定位与手工重绑定。
- **安全与备份**：单管理员初始化（Argon2id + JWT）、TOTP 两步验证、双栏设置中心（账户 / 导入 / 备份 / 2FA）、独立 Worker 实时双格式快照与空库灾备恢复。
- **浏览器扩展（MV3）**：一键直接收藏、窗口批量收藏、行内星标与撤销删除、可折叠侧栏与合集、搜索范围切换、侧栏批注、地址栏 `cb` 搜索、IndexedDB 离线队列、独立标签页与弹窗内嵌设置。

## 快速部署（Docker / GHCR & Docker Hub）

预构建镜像同时支持 `linux/amd64` 与 `linux/arm64`：

```text
# GHCR（推荐）
ghcr.io/tonysen1/cloudbookmark:0.6.2
ghcr.io/tonysen1/cloudbookmark:latest

# Docker Hub
notfazess/cloudbookmark:0.6.2
notfazess/cloudbookmark:latest
```

1. 从 [GitHub Releases](https://github.com/TonySen1/CloudBookmark/releases/tag/v0.6.2) 下载 `docker-compose.release.yml` 和 `default.env.example`。
2. 将 `default.env.example` 重命名为 `.env`，分别用两次 `openssl rand -hex 32` 填写 `DB_PASSWORD` 和 `JWT_SECRET`；若经反向代理域名访问，填写 `PUBLIC_HOST`。
3. 启动服务：

```sh
docker compose -f docker-compose.release.yml up -d --wait
```

默认监听本机 `http://127.0.0.1:13789/`，首次访问创建管理员账户（密码至少 10 位）。

停止服务（保留数据库卷，**不要加 `-v`**）：

```sh
docker compose -f docker-compose.release.yml down
```

从源码构建开发版则使用仓库内的 `docker-compose.yml`：

```sh
docker compose up -d --build --wait
```

## 安装浏览器扩展（Chrome / Edge）

1. 从 [Releases](https://github.com/TonySen1/CloudBookmark/releases/tag/v0.6.2) 下载并解压 `cloudbookmark-0.6.2-chrome.zip`（或源码构建后使用 `apps/extension/.output/chrome-mv3`）。
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择解压目录。

快捷键与用法：

- `Alt+Shift+B`：打开书签库弹窗
- `Alt+Shift+S`：收藏当前页
- `Alt+Shift+P`：打开侧栏与当前页批注
- 地址栏输入 `cb` + 空格：搜索本地缓存书签
- 非本机服务需使用 `HTTPS` 根地址，并在后端 `.env` 配置对应的 `PUBLIC_HOST`

## 备份与灾备恢复

`db`、`app`、`worker` 三个服务中，后台实时备份与网页归档由独立的 `worker` 执行。

- 备份目录挂载在 `/backups/realtime`，包含 `CURRENT`、`versions/`、`objects/`、`latest.json`、`latest.html`（均为明文，请保护权限并保留异盘副本）。
- **只读预检**（不写入数据）：

```sh
docker compose exec -T app node --import tsx scripts/restore.ts
```

- **空库灾备恢复**（详见 [docs/nas-deploy.md](docs/nas-deploy.md) 第 7 节）：

```sh
docker compose run --rm --no-deps -T \
  -e RESTORE_ADMIN_USER=admin \
  -e RESTORE_ADMIN_PASSWORD='至少十位的强密码' \
  app node --import tsx scripts/restore.ts <版本目录名> --apply
```

## 本地开发与验证

需要 Node.js 24 与 pnpm 11：

```sh
pnpm install --frozen-lockfile
pnpm build          # 类型检查 + Web 构建 + 扩展 MV3 打包
pnpm test           # API 与 Worker 集成测试（嵌入式 PostgreSQL）
pnpm test:browser   # Chrome / Edge 端到端与扩展测试
pnpm local          # 本机开发模式（勿与 Docker 同时占用 13789）
```

容器内恢复演练（只使用随机临时测试库）：

```powershell
Get-Content tests/recovery.mjs -Raw | docker compose run --rm --no-deps -T app node --import tsx --input-type=module
```

## 组件归属

- `#403 Email sign-in form`：Web（`apps/web/LoginForm403.tsx`）与扩展（`apps/extension/entrypoints/popup/Login403.tsx`）登录表单，MIT License (c) 2026 Seokwoooo，https://lucianlabs.dev/uxui-prompt/#403

## 开源协议

本项目采用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** 强传染性开源协议发布：

- 任何使用、修改或分发本项目源码及衍生作品的行为，均须以相同的 **AGPL-3.0** 协议公开源码并保留原始版权声明与许可文本。
- **网络服务条款**：如将修改后的版本部署为对外提供网络访问的服务（SaaS / 自托管公开站点等），同样须向用户提供对应的完整修改后源代码。
- 第三方组件 `#403 Email sign-in form` 保留其原有的 MIT License 声明（见上文组件归属）。

完整协议全文见 [LICENSE](LICENSE)。
