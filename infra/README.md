# 反向代理配置说明

这里提供 Nginx、Caddy、Traefik 三种反向代理模板，只代理 **app** 的 Web/API（容器内 3789，宿主机回环 13789）。不要把 `db` 或 `worker` 暴露到代理或公网，也不要通过代理或静态服务器挂载 `/backups`。

## 通用要求

1. 申请并配置 TLS 证书；扩展只接受 HTTPS 根地址（本机 `http://127.0.0.1:13789` 例外）。Web 自身没有 HTTPS 也能用，但公网访问必须走 HTTPS。
2. 在 `.env` 设置 `PUBLIC_HOST=你的域名`（仅主机名，不带端口/协议）。API 会拒绝 `Host` 不是 `127.0.0.1`、`localhost` 或 `PUBLIC_HOST` 的请求（403）。
3. 反代必须保留原始 `Host`，并设置 `X-Forwarded-Proto`。模板中已配置。
4. 请求体上限：应用为 32 MiB，附件经 base64 上传约占 31 MiB，Nginx 模板设为 `40m`；Caddy/Traefik 默认不额外限制。
5. 超时：网页归档/恢复等操作可能较慢，读超时建议不低于 120 秒。
6. 模板中的 `bookmarks.example.com`、证书路径和 `certResolver` 为占位符，启用前请按实际环境替换。模板未在真实 NAS 或公网环境验证（见 `docs/nas-deploy.md` 的未验证清单）。
7. `docker-compose.yml` 默认把 app 发布在 `127.0.0.1:13789`；同一个 Docker 网络里的反向代理容器可直接访问 `http://app:3789`，此时无需发布 app 端口。

## 使用方式

- **Nginx**：复制 `nginx/cloudbookmark.conf` 到站点配置目录（如 `/etc/nginx/conf.d/cloudbookmark.conf`），检查配置后热加载。若 Nginx 与 app 同网络，把 `proxy_pass` 改为 `http://app:3789`。
- **Caddy**：复制 `caddy/Caddyfile` 为实际 `Caddyfile`（或 site 片段），替换域名与反代地址后重启 Caddy。
- **Traefik**：把 `traefik/cloudbookmark.yml` 放入 Traefik 的 file provider 目录（或合并进现有动态配置），替换域名、证书解析器与上游地址；Traefik 需要能访问宿主机回环或与 app 共享网络。

代理启用后验证：

```bash
curl -fsS https://bookmarks.example.com/health/live
curl -fsS https://bookmarks.example.com/health/ready
```

再从浏览器登录管理端并确认扩展在 HTTPS 根地址下可以保存书签；随后检查 `.env` 的 `PUBLIC_HOST` 与实际访问域名一致。
