<div align="center">

# CloudBookmark

[中文](README.md) | English

A self-hosted, single-user bookmark manager (**v0.6.3**) with full-text archiving, web page highlights and annotations, real-time backup & disaster recovery, TOTP 2FA, and a Chrome / Edge MV3 extension.

Architecture: [ARCHITECTURE.md](ARCHITECTURE.md) · NAS Deployment: [docs/nas-deploy.md](docs/nas-deploy.md) · Reverse Proxy Templates: [infra/README.md](infra/README.md)

<p align="center">
  <a href="https://github.com/TonySen1/CloudBookmark/stargazers"><img src="https://img.shields.io/github/stars/TonySen1/CloudBookmark?style=flat&cacheSeconds=1800&label=Stars&color=cfffcf&labelColor=15181e" alt="Stars"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/pulls?q=is%3Amerged"><img src="https://img.shields.io/github/issues-search?query=repo%3ATonySen1%2FCloudBookmark%20is%3Apr%20is%3Amerged&style=flat&cacheSeconds=1800&label=Merged%20PRs&color=cfffcf&labelColor=15181e" alt="Merged PRs"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/network/members"><img src="https://img.shields.io/github/forks/TonySen1/CloudBookmark?style=flat&cacheSeconds=1800&label=Forks&color=cfffcf&labelColor=15181e" alt="Forks"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/graphs/contributors"><img src="https://img.shields.io/github/contributors/TonySen1/CloudBookmark?style=flat&cacheSeconds=1800&label=Contributors&color=cfffcf&labelColor=15181e" alt="Contributors"></a>
  <a href="https://github.com/TonySen1/CloudBookmark/releases"><img src="https://img.shields.io/github/downloads/TonySen1/CloudBookmark/total?style=flat&cacheSeconds=1800&label=Downloads&color=cfffcf&labelColor=15181e" alt="Downloads"></a>
  <a href="https://hub.docker.com/r/notfazess/cloudbookmark"><img src="https://img.shields.io/docker/pulls/notfazess/cloudbookmark?style=flat&cacheSeconds=1800&label=Docker%20Pulls&color=cfffcf&labelColor=15181e" alt="Docker Pulls"></a>
</p>

</div>

## Screenshots

<p align="center">
  <img src="docs/images/web-preview.png" alt="CloudBookmark Web UI" width="100%">
</p>
<p align="center"><sub>Web UI (Dark Teal Theme · List View)</sub></p>

<p align="center">
  <img src="docs/images/extension-preview.png" alt="CloudBookmark Browser Extension Popup" width="640">
</p>
<p align="center"><sub>Chrome / Edge Extension Popup (One-Click Save & Collapsible Sidebar)</sub></p>

## Features

- **Bookmark Management**: Nested collections, tags, multi-select bulk actions, drag-and-drop sorting and moving, context menus, trash, duplicate merging, manual dead-link checks, and due reminders.
- **Views & Themes**: List, grid, and masonry layouts; non-modal field filter & sort dropdowns; light, dark, and system themes with unified teal palette.
- **Archiving & Search**: Offline article extraction and PDF text indexing (PostgreSQL + `pg_trgm`), file attachments (up to 23 MiB: PDF, PNG, JPEG, GIF, MP4, ID3 MP3).
- **Highlights & Annotations**: Four-color highlights and text notes on both archived articles and live web pages, with context-based anchor relocation and manual rebinding.
- **Security & Backup**: Single-admin setup (Argon2id + rotating JWT refresh), TOTP two-factor authentication, two-column settings center (Account / Import / Backup / 2FA), standalone Worker for real-time dual-format snapshots, and empty-volume disaster recovery.
- **Browser Extension (MV3)**: One-click save, batch window capture, inline star & undo trash, collapsible sidebar & collections, scoped search toggle, side panel annotations, `cb` omnibox search, IndexedDB offline queue, and standalone-tab & in-popup settings.

## Quick Start (Docker / GHCR & Docker Hub)

Prebuilt multi-arch images support `linux/amd64` and `linux/arm64`:

```text
# GHCR (recommended)
ghcr.io/tonysen1/cloudbookmark:0.6.3
ghcr.io/tonysen1/cloudbookmark:latest

# Docker Hub
notfazess/cloudbookmark:0.6.3
notfazess/cloudbookmark:latest
```

1. Download `docker-compose.release.yml` and `default.env.example` from [GitHub Releases](https://github.com/TonySen1/CloudBookmark/releases/tag/v0.6.3).
2. Rename `default.env.example` to `.env`, generate two independent values with `openssl rand -hex 32` for `DB_PASSWORD` and `JWT_SECRET`, and set `PUBLIC_HOST` if deploying behind a reverse proxy domain.
3. Start the stack:

```sh
docker compose -f docker-compose.release.yml up -d --wait
```

The app listens on `http://127.0.0.1:13789/` by default. On first visit, create the admin account (minimum 10-character password).

Stop services while preserving database volumes (**do not pass `-v`**):

```sh
docker compose -f docker-compose.release.yml down
```

To build from source instead, use `docker-compose.yml`:

```sh
docker compose up -d --build --wait
```

## Browser Extension (Chrome / Edge)

1. Download and unzip `cloudbookmark-0.6.3-chrome.zip` from [Releases](https://github.com/TonySen1/CloudBookmark/releases/tag/v0.6.3) (or build from source to `apps/extension/.output/chrome-mv3`).
2. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.

Shortcuts & usage:

- `Alt+Shift+B`: Open the popup library
- `Alt+Shift+S`: Save the current page
- `Alt+Shift+P`: Open the side panel & page annotations
- Address bar `cb` + Space: Search cached bookmarks
- Remote servers require `HTTPS` and matching `PUBLIC_HOST` in backend `.env`

## Backup & Disaster Recovery

Background backups and web archiving run in the dedicated `worker` container (`db`, `app`, `worker`).

- Backups are stored under `/backups/realtime` (`CURRENT`, `versions/`, `objects/`, `latest.json`, `latest.html`). Backups are plaintext — restrict permissions and keep an off-disk copy.
- **Read-only preflight check** (writes nothing):

```sh
docker compose exec -T app node --import tsx scripts/restore.ts
```

- **Fresh empty-volume restore** (see [docs/nas-deploy.md](docs/nas-deploy.md) section 7):

```sh
docker compose run --rm --no-deps -T \
  -e RESTORE_ADMIN_USER=admin \
  -e RESTORE_ADMIN_PASSWORD='strong-password-10+' \
  app node --import tsx scripts/restore.ts <generation-id> --apply
```

## Local Development & Tests

Requires Node.js 24 and pnpm 11:

```sh
pnpm install --frozen-lockfile
pnpm build          # Type check + Web build + MV3 extension zip
pnpm test           # API & Worker integration tests (embedded PostgreSQL)
pnpm test:browser   # Chrome / Edge end-to-end & extension tests
pnpm local          # Local dev mode (do not run on 13789 alongside Docker)
```

Container recovery drill (uses isolated temporary test databases only):

```powershell
Get-Content tests/recovery.mjs -Raw | docker compose run --rm --no-deps -T app node --import tsx --input-type=module
```

## Component Attribution

- `#403 Email sign-in form`: Web (`apps/web/LoginForm403.tsx`) and Extension (`apps/extension/entrypoints/popup/Login403.tsx`) login forms, MIT License (c) 2026 Seokwoooo, https://lucianlabs.dev/uxui-prompt/#403

## License

This project is licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** (strong network copyleft):

- Any use, modification, or distribution of this source code or derivative works must be released under the same **AGPL-3.0** license with original copyright and license notices intact.
- **Network use clause**: If you deploy a modified version as a network-accessible service (SaaS or public self-hosted instance), you must make the corresponding complete modified source code available to users.
- The third-party `#403 Email sign-in form` component retains its original MIT License notice (see attribution above).

Full text: [LICENSE](LICENSE).
