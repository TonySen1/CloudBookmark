import { SettingsDialog } from "./SettingsDialog";
import { failureText } from "./Archives";
import { Reminders } from "./Reminders";
import { Duplicates, LinkChecks, type Checks } from "./Maintenance";
import { canonicalUrl } from "../../packages/domain/url";
import { useOrganize } from "./Organize";
import { Tools } from "./Tools";
import { Archives, archiveNames, RemoteCover, type Stage } from "./Archives";
import {
  Database,
  BookOpen,
  Star,
  Archive,
  Image as Picture,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Bookmark,
  Cloud,
  Folder,
  FolderPlus,
  Inbox,
  Trash2,
  Search,
  Plus,
  LayoutGrid,
  List,
  LogOut,
  Download,
  Upload,
  RotateCcw,
  Pencil,
  Menu,
  X,
  ChevronRight,
  Library,
  ArrowUpRight,
  RefreshCw,
  Sun,
  Moon,
  Monitor,
  Type,
  Columns3,
  SlidersHorizontal,
  Copy,
  Settings,
  HeartPulse,
  Bell,
  BellRing,
} from "lucide-react";
import { client, type Tokens } from "../../packages/domain/client";
import type { Link, Folder as Group } from "../../packages/domain/html";
import { applyTheme, useTheme } from "./theme";
import "./style.css";
type Layout = "list" | "grid" | "title" | "masonry";
const layouts = [
  ["list", List, "列表视图"],
  ["grid", LayoutGrid, "网格视图"],
  ["title", Type, "标题视图"],
  ["masonry", Columns3, "瀑布流视图"],
] as const;
const fieldsList = [
  ["domain", "域名"],
  ["time", "时间"],
  ["summary", "摘要"],
  ["note", "笔记"],
  ["tags", "标签"],
] as const;
type Field = (typeof fieldsList)[number][0];
function readLayout(): Layout {
  const v = localStorage.layout;
  return v === "grid" || v === "title" || v === "masonry" ? v : "list";
}
function readFields(): Record<Field, boolean> {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(localStorage.fields || "{}") || {};
  } catch {}
  return {
    domain: saved.domain !== false,
    time: saved.time !== false,
    summary: saved.summary !== false,
    note: saved.note !== false,
    tags: saved.tags !== false,
  };
}
function localInput(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    "-" +
    pad(d.getMonth() + 1) +
    "-" +
    pad(d.getDate()) +
    "T" +
    pad(d.getHours()) +
    ":" +
    pad(d.getMinutes())
  );
}
function localIso(v: string) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw Error("提醒时间无效");
  return d.toISOString();
}
import { LoginForm403 } from "./LoginForm403";
import { BrandMark } from "./BrandMark";
const brand = (
  <div className="brand">
    <span>
      <BrandMark size={28} />
    </span>
    CloudBookmark
  </div>
);
function save(t: Tokens | null) {
  if (t) sessionStorage.setItem("auth", JSON.stringify(t));
  else {
    sessionStorage.removeItem("auth");
    location.reload();
  }
}
const auth = JSON.parse(sessionStorage.getItem("auth") || "null");
const api = client("", auth, save);
function Login() {
  const [setup, set] = useState<boolean>(),
    [error, err] = useState(""),
    [isDark, setIsDark] = useState(
      () => document.documentElement.dataset.theme === "dark",
    );
  useEffect(() => {
    api("status")
      .then((r) => set(!r.initialized))
      .catch((e) => err(e.message));
  }, []);
  function toggleTheme() {
    const next = isDark ? "light" : "dark";
    localStorage.setItem("theme", next);
    applyTheme(next);
    setIsDark(next === "dark");
  }
  return (
    <main className="login">
      <button
        type="button"
        className="login-theme-btn"
        aria-label="切换明暗主题"
        title={isDark ? "切换浅色主题" : "切换深色主题"}
        onClick={toggleTheme}
      >
        {isDark ? <Sun size={18} /> : <Moon size={18} />}
      </button>
      <div className="login-stage">
        {brand}
        <h1>
          {setup === undefined
            ? "正在连接…"
            : setup
              ? "创建管理员账号"
              : "登录书签库"}
        </h1>
        <LoginForm403
          setup={setup}
          initialError={error}
          onSubmit={async (cred) => {
            save(await api(setup ? "setup" : "login", cred));
          }}
          onDone={() => location.reload()}
        />
      </div>
    </main>
  );
}
type Edit =
  | { kind: "link"; item?: Link }
  | { kind: "folder"; parent?: string; item?: Group };
function SiteIcon({ link }: { link: Link }) {
  const { hostname, origin } = new URL(link.url);
  const [attempt, next] = useState(0);
  const candidates = [
    ...new Set(
      [link.icon, origin + "/favicon.ico"].filter(
        (url): url is string =>
          !!url && (/^(https:\/\/|data:image\/)/i.test(url) ||
            url.startsWith(location.origin + "/")),
      ),
    ),
  ];
  const src = candidates[attempt];
  const hue = [...hostname].reduce((sum, x) => sum + x.charCodeAt(0), 0) % 360;
  return (
    <div
      aria-hidden="true"
      className="letter"
      style={{
        background: src ? "var(--letter-bg)" : "hsl(" + hue + " 56% var(--letter-l))",
      }}
    >
      {src ? (
        <img
          key={src}
          src={src}
          alt=""
          width="26"
          height="26"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => next(attempt + 1)}
        />
      ) : (
        hostname.replace(/^www\./, "")[0]?.toUpperCase()
      )}
    </div>
  );
}
function App() {
  const [theme, setTheme] = useTheme();
  const [covers, showCovers] = useState(localStorage.covers === "on"),
    [stage, chooseStage] = useState<Stage>("all");
  const [data, set] = useState<{ folders: Group[]; links: Link[] }>({
      folders: [],
      links: [],
    }),
    [view, select] = useState("all"),
    [q, search] = useState(""),
    [tag, filter] = useState(""),
    [edit, open] = useState<Edit>(),
    [mode, layout] = useState<Layout>(readLayout),
    [fields, setFields] = useState(readFields),
    [fieldPanel, showFields] = useState(false),
    [menu, toggle] = useState(false),
    [notice, say] = useState(""),
    [busy, wait] = useState(false),
    [checks, setChecks] = useState<Checks>({ running: false, items: [] }),
    [ready, loaded] = useState(false),
    [now, setNow] = useState(() => Date.now()),
    [version, setVersion] = useState("0.6.1"),
    [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    api("status")
      .then((r) => {
        if (r?.version) setVersion(String(r.version));
      })
      .catch(() => {});
  }, []);
  const visual = mode === "grid" || mode === "masonry",
    layoutClass =
      mode === "grid"
        ? "tiles"
        : mode === "masonry"
          ? "masonry"
          : mode === "title"
            ? "rows titles"
            : "rows";
  const { folders, links } = data;
  const active = links.filter((b) => !b.trashed),
    tags = [...new Set(active.flatMap((b) => b.tags))].sort();
  const dupes = new Set<string>(),
    seenDupes = new Map<string, string[]>();
  for (const b of active) {
    const key = canonicalUrl(b.url);
    if (!key) continue;
    const list = seenDupes.get(key) || [];
    list.push(b.id);
    seenDupes.set(key, list);
  }
  for (const ids of seenDupes.values())
    if (ids.length > 1) ids.forEach((id) => dupes.add(id));
  const checkHits = new Set(
    checks.items
      .filter((x) => x.state !== "ok" && x.state !== "blocked")
      .map((x) => x.bookmark),
  );
  const remindAll = active.filter((b) => b.remind_at),
    dueRemind = remindAll.filter((b) => Date.parse(b.remind_at!) <= now);
  const group = folders.find((f) => f.id === view);
  const title =
    group?.title ||
    (
      {
        all: "全部书签",
        none: "未分类",
        trash: "回收站",
        stars: "星标书签",
        archive: "网页归档",
        dupes: "重复书签",
        checks: "死链检查",
        reminders: "到期提醒",
      } as Record<string, string>
    )[view];
  function matches(b: Link, v: string) {
    if (v === "dupes") return !b.trashed && dupes.has(b.id);
    if (v === "checks") return checkHits.has(b.id);
    if (v === "reminders") return !b.trashed && !!b.remind_at;
    if (v === "stars") return !b.trashed && !!b.favorite;
    if (v === "archive") return !b.trashed && !!b.archive;
    return v === "trash"
      ? !!b.trashed
      : !b.trashed &&
          (v === "all" || (v === "none" ? !b.collection : b.collection === v));
  }
  const [tool, tools] = useState<Link | "backup">(),
    [hits, results] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    results([]);
    const timer = setTimeout(() => {
      if (q.trim())
        api("search", { q })
          .then((ids) => {
            if (live) results(ids);
          })
          .catch((e) => say(e.message));
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, data]);
  const found = new Set(hits);
  const maintenance =
    view === "checks" || view === "dupes" || view === "reminders";
  const shown = maintenance ? [] : links.filter(
    (b) =>
      matches(b, view) &&
      (view !== "archive" || stage === "all" || b.archive === stage) &&
      (!tag || b.tags.includes(tag)) &&
      (!q.trim() || found.has(b.id)),
  );
  async function refresh() {
    const [lib, ck] = await Promise.all([
      api("library"),
      api("link-checks").catch(() => ({ running: false, items: [] })),
    ]);
    set(lib);
    setChecks(ck);
    loaded(true);
  }
  async function refreshChecks() {
    setChecks(await api("link-checks"));
  }
  useEffect(() => {
    refresh().catch((e) => say(e.message));
    const check = () => refresh().catch((e) => say(e.message));
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    let sent: Record<string, string> = {};
    try {
      sent = JSON.parse(localStorage.reminded || "{}") || {};
    } catch {}
    let changed = false;
    const live = new Set(remindAll.map((b) => b.id));
    for (const k of Object.keys(sent))
      if (!live.has(k)) {
        delete sent[k];
        changed = true;
      }
    for (const b of dueRemind) {
      if (sent[b.id] === b.remind_at) continue;
      try {
        new Notification("CloudBookmark 到期提醒", {
          body: b.title + "\n" + b.url,
          tag: "cloudbookmark-" + b.id,
        });
        sent[b.id] = b.remind_at!;
        changed = true;
      } catch {}
    }
    if (changed) localStorage.reminded = JSON.stringify(sent);
  }, [active, now]);
  async function run(fn: () => Promise<any>) {
    wait(true);
    say("");
    try {
      await fn();
    } catch (e: any) {
      say(e.message);
    } finally {
      wait(false);
    }
  }
  function go(id: string) {
    select(id);
    chooseStage("all");
    toggle(false);
    filter("");
    search("");
    say("");
  }
  function tree(parent: string | null, depth = 0): React.ReactNode {
    return folders
      .filter((f) => f.parent === parent)
      .map((f) => (
        <React.Fragment key={f.id}>
          <button
            {...ops.folder(f)}
            style={{ paddingLeft: 12 + depth * 16 }}
            className={view === f.id ? "on" : ""}
            onClick={() => go(f.id)}
          >
            <Folder />
            <span className="truncate">{f.title}</span>
            <small>{active.filter((b) => b.collection === f.id).length}</small>
          </button>
          {tree(f.id, depth + 1)}
        </React.Fragment>
      ));
  }
  function path(f: Group): string {
    const p = folders.find((v) => v.id === f.parent);
    return (p ? path(p) + " / " : "") + f.title;
  }
  const ops = useOrganize({
    shown,
    folders,
    scope: JSON.stringify([view, stage, q, tag]),
    api,
    busy,
    refresh,
    say,
    path,
    editLink: (item) => open({ kind: "link", item }),
    editFolder: (item) => open({ kind: "folder", item }),
    child: (f) => open({ kind: "folder", parent: f.id }),
  });
  const info = notice && (
    <div className="notice" role="status">
      {notice}
      <button aria-label="关闭提示" onClick={() => say("")}>
        <X />
      </button>
    </div>
  );
  return (
    <div className="shell">
      {ops.overlays}
      {menu && <div className="veil" onClick={() => toggle(false)} />}
      <aside className={menu ? "show" : ""}>
        {brand}
        <div className="brand-ver">v{version}</div>
        <nav>
          {[
            ["all", "全部书签", Library],
            ["stars", "星标书签", Star],
            ["archive", "网页归档", Archive],
            ["dupes", "重复书签", Copy],
            ["checks", "死链检查", HeartPulse],
            ["reminders", "到期提醒", Bell],
            ["none", "未分类", Inbox],
            ["trash", "回收站", Trash2],
          ].map(([v, t, I]: any) => (
            <button
              key={v}
              {...(v === "none" ? ops.unsorted : {})}
              className={view === v ? "on" : ""}
              onClick={() => go(v)}
            >
              <I />
              {t}
              <small>{links.filter((b) => matches(b, v)).length}</small>
            </button>
          ))}
          <h3>
            合集
            <button
              title="新建合集"
              onClick={() => {
                toggle(false);
                open({ kind: "folder" });
              }}
            >
              <FolderPlus />
            </button>
          </h3>
          {tree(null)}
          <h3>标签</h3>
          <section>
            {tags.map((t) => (
              <button
                className={tag === t ? "on" : ""}
                key={t}
                onClick={() => {
                  go("all");
                  filter(tag === t ? "" : t);
                }}
              >
                # {t}
              </button>
            ))}
            {!tags.length && <small>保存书签时可添加标签</small>}
          </section>
        </nav>
        <button
          onClick={() => {
            toggle(false);
            tools("backup");
          }}
        >
          <Database />
          备份与恢复
        </button>
        <footer>
          <button
            title="导入 HTML"
            disabled={busy}
            onClick={() => document.getElementById("file")?.click()}
          >
            <Upload />
            导入
          </button>
          <input
            hidden
            id="file"
            type="file"
            accept=".html,.htm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file && confirm("将文件中的书签追加到当前书签库？"))
                run(async () => {
                  const r = await api("import", { html: await file.text() });
                  await refresh();
                  go("all");
                  say(
                    "已导入 " +
                      r.count +
                      " 条，跳过 " +
                      r.skipped +
                      " 条无效链接",
                  );
                });
            }}
          />
          <button
            title="导出 HTML"
            onClick={() =>
              run(async () => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(await api("export"));
                a.download = "CloudBookmark.html";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
              })
            }
          >
            <Download />
            导出
          </button>
          <button
            title="设置"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings />
          </button>
          <button
            title="退出登录"
            onClick={() =>
              run(async () => {
                await api("logout", {});
                save(null);
              })
            }
          >
            <LogOut />
          </button>
        </footer>
      </aside>
      <main>
        <header>
          <button className="mobile" title="导航" onClick={() => toggle(true)}>
            <Menu />
          </button>
          <div className="search">
            <Search />
            <input
              type="search"
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder="搜索书签、标签、归档或 PDF"
              aria-label="搜索"
            />
          </div>
          <button className="primary" onClick={() => open({ kind: "link" })}>
            <Plus />
            添加书签
          </button>
        </header>
        {tool && (
          <Tools
            api={api}
            target={tool}
            close={() => tools(undefined)}
            reload={async () => {
              go("all");
              await refresh();
            }}
          />
        )}
        <article>
          <div className="bar">
            <h1 className="truncate">{title}</h1>
            {group && (
              <button
                title="编辑合集"
                onClick={() => open({ kind: "folder", item: group })}
              >
                <Pencil />
              </button>
            )}
            <small>
              {view === "checks"
                ? checks.items.length
                : view === "dupes"
                  ? dupes.size
                  : view === "reminders"
                    ? remindAll.length
                    : shown.length}{" "}
              条
            </small>
            <button
              title="刷新"
              style={{ marginLeft: "auto" }}
              onClick={() => run(refresh)}
            >
              <RefreshCw />
            </button>
            {visual && !maintenance && (
              <button
                aria-pressed={covers}
                title={covers ? "隐藏外部封面" : "显示外部封面"}
                onClick={() => {
                  if (
                    !covers &&
                    !confirm(
                      "将从书签提供的 HTTPS 图片地址加载封面，图片服务器会收到请求。是否启用？",
                    )
                  )
                    return;
                  showCovers(!covers);
                  localStorage.covers = covers ? "off" : "on";
                }}
              >
                <Picture />
              </button>
            )}
            {!maintenance && (
              <button
                title="显示字段"
                aria-pressed={fieldPanel}
                className={fieldPanel ? "chosen" : ""}
                onClick={() => showFields(!fieldPanel)}
              >
                <SlidersHorizontal />
              </button>
            )}
            {!maintenance && ops.trigger}
            {!maintenance && (
            <div className="switch" role="group" aria-label="布局">
              {layouts.map(([value, I, label]) => (
                <button
                  key={value}
                  title={label}
                  aria-pressed={mode === value}
                  className={mode === value ? "chosen" : ""}
                  onClick={() => {
                    layout(value);
                    localStorage.layout = value;
                  }}
                >
                  <I />
                </button>
              ))}
            </div>
            )}
            <div className="switch" role="group" aria-label="主题">
              {(
                [
                  ["light", Sun, "浅色主题"],
                  ["dark", Moon, "深色主题"],
                  ["system", Monitor, "跟随系统"],
                ] as const
              ).map(([value, I, label]) => (
                <button
                  key={value}
                  title={label}
                  aria-pressed={theme === value}
                  className={theme === value ? "chosen" : ""}
                  onClick={() => setTheme(value)}
                >
                  <I />
                </button>
              ))}
            </div>
          </div>
          {fieldPanel && (
            <dialog
              className="fields"
              aria-label="显示字段"
              ref={(el) => {
                if (el && !el.open) el.showModal();
              }}
              onCancel={() => showFields(false)}
            >
              <div className="bar">
                <h2>显示字段</h2>
                <button
                  type="button"
                  title="关闭"
                  onClick={() => showFields(false)}
                >
                  <X />
                </button>
              </div>
              <p>标题始终显示，标题视图只显示标题与操作。偏好只保存在当前浏览器。</p>
              <div className="field-list">
                {fieldsList.map(([key, label]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={fields[key]}
                      onChange={() => {
                        const next = { ...fields, [key]: !fields[key] };
                        setFields(next);
                        localStorage.fields = JSON.stringify(next);
                      }}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </dialog>
          )}
          {tag && (
            <button className="on" onClick={() => filter("")}>
              # {tag}
              <X />
            </button>
          )}
          {ready && dueRemind.length > 0 && view !== "reminders" && (
            <div className="due-banner" role="alert">
              <BellRing />
              <span className="truncate">
                到期提醒：{dueRemind[0].title}
                {dueRemind.length > 1
                  ? " 等 " + dueRemind.length + " 条"
                  : ""}
              </span>
              <button onClick={() => go("reminders")}>查看</button>
            </div>
          )}
          {view === "archive" && (
            <Archives
              api={api}
              stage={stage}
              choose={chooseStage}
              active={active}
              refresh={refresh}
              say={say}
            />
          )}
          {view === "dupes" && (
            <Duplicates
              active={active}
              folders={folders}
              path={path}
              api={api}
              busy={busy}
              refresh={refresh}
              say={say}
            />
          )}
          {view === "checks" && (
            <LinkChecks
              checks={checks}
              api={api}
              busy={busy}
              refresh={refresh}
              refreshChecks={refreshChecks}
              say={say}
            />
          )}
          {view === "reminders" && (
            <Reminders
              links={active}
              now={now}
              api={api}
              busy={busy}
              refresh={refresh}
              say={say}
            />
          )}
          {!maintenance && ops.toolbar}
          {!edit && info}
          <div className={layoutClass}>
            {shown.map((b) => {
              const domain = new URL(b.url).hostname,
                folder = folders.find((f) => f.id === b.collection);
              return (
                <div key={b.id} className="entry" {...ops.entry(b)}>
                  {ops.check(b)}
                  {mode !== "title" && (
                    <SiteIcon key={b.url + (b.icon || "")} link={b} />
                  )}
                  {visual && covers && (
                    <RemoteCover key={b.cover} src={b.cover} />
                  )}
                  <div className="content">
                    <a
                      className="truncate"
                      target="_blank"
                      rel="noreferrer"
                      draggable={false}
                      href={b.url}
                      title={b.url}
                    >
                      {b.title}
                    </a>
                    {mode !== "title" && (
                      <>
                        {(fields.domain || fields.time || folder) && (
                          <div className="meta">
                            {fields.domain && (
                              <span className="truncate">{domain}</span>
                            )}
                            {folder && (
                              <>
                                <ChevronRight size={12} />
                                <span className="truncate">{folder.title}</span>
                              </>
                            )}
                            {fields.time && (
                              <time>{new Date(b.created).toLocaleDateString()}</time>
                            )}
                          </div>
                        )}
                        {b.remind_at && (
                          <span
                            className={
                              "remind-chip" +
                              (Date.parse(b.remind_at) <= now ? " due" : "")
                            }
                            title={
                              "提醒时间 " +
                              new Date(b.remind_at).toLocaleString()
                            }
                          >
                            <Bell size={12} />
                            {new Date(b.remind_at).toLocaleDateString()}
                          </span>
                        )}
                        {fields.summary && b.summary && (
                          <p className="line-clamp-2 summary">{b.summary}</p>
                        )}
                        {view === "archive" && b.archive && (
                          <button
                            className={"doc-state " + b.archive}
                            onClick={() => tools(b)}
                          >
                            {b.archive === "failed"
                              ? failureText(b.archive_error)
                              : archiveNames[b.archive]}{" "}
                            · 查看详情
                          </button>
                        )}
                        {fields.note && b.note && (
                          <p className="line-clamp-2">{b.note}</p>
                        )}
                        {fields.tags &&
                          b.tags.map((t) => (
                            <button
                              key={t}
                              className="tag"
                              onClick={() => filter(tag === t ? "" : t)}
                            >
                              #{t}
                            </button>
                          ))}
                      </>
                    )}
                  </div>
                  <div className="actions">
                    {!b.trashed && (
                      <button
                        title={b.favorite ? "取消星标" : "添加星标"}
                        className={b.favorite ? "starred" : ""}
                        disabled={busy}
                        aria-pressed={!!b.favorite}
                        onClick={() =>
                          run(async () => {
                            await api("star", {
                              id: b.id,
                              version: b.version,
                              favorite: !b.favorite,
                            });
                            await refresh();
                          })
                        }
                      >
                        <Star fill={b.favorite ? "currentColor" : "none"} />
                      </button>
                    )}
                    <button title="归档与附件" onClick={() => tools(b)}>
                      <BookOpen />
                    </button>
                    {!b.trashed && (
                      <button
                        title="编辑书签"
                        onClick={() => open({ kind: "link", item: b })}
                      >
                        <Pencil />
                      </button>
                    )}
                    <button
                      disabled={busy}
                      title={b.trashed ? "恢复" : "移至回收站"}
                      onClick={() =>
                        run(async () => {
                          await api(b.trashed ? "restore" : "trash", {
                            id: b.id,
                            version: b.version,
                          });
                          await refresh();
                        })
                      }
                    >
                      {b.trashed ? <RotateCcw /> : <Trash2 />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {ready && !shown.length && !maintenance && (
            <div className="empty">
              <Bookmark size={44} />
              <h2>
                {q || tag
                  ? "没有匹配的书签"
                  : view === "stars"
                    ? "还没有星标书签"
                    : view === "archive"
                      ? "当前筛选下没有归档"
                      : view === "trash"
                        ? "回收站为空"
                        : "这里还没有书签"}
              </h2>
              {q || tag ? (
                <button className="on" onClick={() => go(view)}>
                  清除筛选
                </button>
              ) : (
                view !== "trash" &&
                view !== "archive" &&
                view !== "stars" && (
                  <p>点击「添加书签」，或从浏览器导入 HTML 文件。</p>
                )
              )}
            </div>
          )}
        </article>
      </main>
      {edit && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={() => open(undefined)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const values = Object.fromEntries(
                new FormData(e.currentTarget),
              ) as Record<string, string>;
              const { remind, ...rest } = values;
              run(async () => {
                const link = edit.kind === "link";
                const r = await api(link ? "bookmarks" : "collections", {
                  id: edit.item?.id,
                  ...rest,
                  ...(link
                    ? {
                        version: edit.item?.version,
                        tags: rest.tags.split(/[,，]/).map((t) => t.trim()),
                        remind_at: remind ? localIso(remind) : null,
                      }
                    : {}),
                });
                open(undefined);
                go(link ? values.collection || "all" : r.id);
                await refresh();
              });
            }}
          >
            <div className="bar">
              <h2>
                {edit.item ? "编辑" : edit.kind === "link" ? "添加" : "新建"}
                {edit.kind === "link" ? "书签" : "合集"}
              </h2>
              <button
                type="button"
                title="关闭"
                onClick={() => open(undefined)}
              >
                <X />
              </button>
            </div>
            {info}
            {edit.kind === "link" && (
              <label>
                网址
                <input
                  required
                  type="url"
                  name="url"
                  placeholder="https://"
                  defaultValue={edit.item?.url}
                />
              </label>
            )}
            <label>
              {edit.kind === "link" ? "标题" : "合集名称"}
              <input
                name="title"
                required={edit.kind === "folder"}
                placeholder={edit.kind === "link" ? "留空使用域名" : ""}
                defaultValue={edit.item?.title}
              />
            </label>
            <label>
              {edit.kind === "link" ? "合集" : "上级合集"}
              <select
                name={edit.kind === "link" ? "collection" : "parent"}
                defaultValue={
                  edit.item
                    ? edit.kind === "link"
                      ? edit.item.collection || ""
                      : edit.item.parent || ""
                    : (edit.kind === "folder" ? edit.parent : undefined) ||
                      group?.id ||
                      ""
                }
              >
                <option value="">
                  {edit.kind === "link" ? "未分类" : "顶层"}
                </option>
                {folders
                  .filter((f) => f.id !== edit.item?.id)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {path(f)}
                    </option>
                  ))}
              </select>
            </label>
            {edit.kind === "link" && (
              <>
                <label>
                  标签
                  <input
                    name="tags"
                    placeholder="用逗号分隔"
                    defaultValue={edit.item?.tags.join(", ")}
                  />
                </label>
                <label>
                  笔记
                  <textarea name="note" defaultValue={edit.item?.note} />
                </label>
                <label>
                  提醒时间
                  <input
                    type="datetime-local"
                    name="remind"
                    defaultValue={localInput(edit.item?.remind_at)}
                  />
                </label>
                <small className="hint">
                  留空表示不提醒；到期后显示在「到期提醒」中。
                </small>
              </>
            )}
            <div className="bar">
              {edit.kind === "folder" && edit.item && (
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("删除合集并将其中的书签移至未分类？"))
                      run(async () => {
                        await api("remove-folder", { id: edit.item?.id });
                        open(undefined);
                        go("all");
                        await refresh();
                      });
                  }}
                >
                  删除合集
                </button>
              )}
              <button
                className="primary"
                disabled={busy}
                style={{ marginLeft: "auto" }}
              >
                保存
              </button>
            </div>
          </form>
        </dialog>
      )}
      {settingsOpen && (
        <SettingsDialog
          api={api}
          version={version}
          onClose={() => setSettingsOpen(false)}
          onChanged={refresh}
          onOpenBackup={() => tools("backup")}
        />
      )}
    </div>
  );
}
applyTheme();
createRoot(document.getElementById("root")!).render(auth ? <App /> : <Login />);
