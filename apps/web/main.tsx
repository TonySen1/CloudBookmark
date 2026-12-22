import { SettingsDialog } from "./SettingsDialog";
import { failureText } from "./Archives";
import { Reminders } from "./Reminders";
import { Duplicates, LinkChecks, type Checks } from "./Maintenance";
import { canonicalUrl } from "../../packages/domain/url";
import { useOrganize } from "./Organize";
import { Tools } from "./Tools";
import { Archives, archiveNames, RemoteCover, type Stage } from "./Archives";
import {
  BookOpen,
  Star,
  Archive,
  Image as Picture,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Bookmark,
  Folder,
  FolderPlus,
  Inbox,
  Trash2,
  Search,
  Plus,
  LayoutGrid,
  List,
  LogOut,
  RotateCcw,
  Pencil,
  Menu,
  X,
  ChevronRight,
  ChevronDown,
  Library,
  RefreshCw,
  Sun,
  Moon,
  Columns3,
  SlidersHorizontal,
  Copy,
  Settings,
  HeartPulse,
  Bell,
  BellRing,
  ArrowDownWideNarrow,
  MoreHorizontal,
  Check,
  CheckSquare,
} from "lucide-react";
import { client, type Tokens } from "../../packages/domain/client";
import type { Link, Folder as Group } from "../../packages/domain/html";
import { applyTheme, useTheme } from "./theme";
import "./style.css";
import { useListMotion } from "../../packages/motion";
type Layout = "list" | "grid" | "masonry";
const layouts = [
  ["list", List, "列表视图", "列表"],
  ["grid", LayoutGrid, "网格视图", "网格"],
  ["masonry", Columns3, "分栏视图", "分栏"],
] as const;
type SortKey = "default" | "newest" | "oldest" | "title" | "domain";
const sortOptions: readonly [SortKey, string][] = [
  ["default", "默认顺序"],
  ["newest", "最新收藏"],
  ["oldest", "最早收藏"],
  ["title", "按标题"],
  ["domain", "按网站"],
];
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
  return v === "grid" || v === "masonry" ? v : "list";
}
function readSort(): SortKey {
  const v = localStorage.sort;
  return sortOptions.some(([k]) => k === v) ? (v as SortKey) : "default";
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
    [sort, setSort] = useState<SortKey>(readSort),
    [openMenu, setOpenMenu] = useState<"" | "fields" | "sort" | "view" | "more">(""),
    [collectionsOpen, setCollectionsOpen] = useState(
      () => localStorage.collectionsOpen !== "false",
    ),
    [collapsedFolders, setCollapsedFolders] = useState<string[]>(() => {
      try {
        const v = JSON.parse(localStorage.collapsedFolders || "[]");
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    }),
    [maintOpen, setMaintOpen] = useState(false),
    [undoTrash, setUndoTrash] = useState<{ id: string; version: number } | null>(null),
    [fields, setFields] = useState(readFields),
    [menu, toggle] = useState(false),
    [notice, say] = useState(""),
    [busy, wait] = useState(false),
    [checks, setChecks] = useState<Checks>({ running: false, items: [] }),
    [ready, loaded] = useState(false),
    [now, setNow] = useState(() => Date.now()),
    [version, setVersion] = useState("0.6.3"),
    [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    api("status")
      .then((r) => {
        if (r?.version) setVersion(String(r.version));
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!openMenu) return;
    const onClick = () => setOpenMenu("");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu("");
    };
    window.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);
  const visual = mode === "grid" || mode === "masonry",
    layoutClass =
      mode === "grid" ? "tiles" : mode === "masonry" ? "masonry" : "rows";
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
  const shownBase = maintenance ? [] : links.filter(
    (b) =>
      matches(b, view) &&
      (view !== "archive" || stage === "all" || b.archive === stage) &&
      (!tag || b.tags.includes(tag)) &&
      (!q.trim() || found.has(b.id)),
  );
  const shown = [...shownBase];
  if (sort === "newest")
    shown.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  else if (sort === "oldest")
    shown.sort((a, b) => Date.parse(a.created) - Date.parse(b.created));
  else if (sort === "title")
    shown.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
  else if (sort === "domain")
    shown.sort((a, b) =>
      new URL(a.url).hostname.localeCompare(new URL(b.url).hostname),
    );
  const listRef = useListMotion(shown, layoutClass + covers, view + ":" + tag + ":" + stage);
  const trashCount = links.filter((b) => b.trashed).length;
  const archivePending = active.filter(
    (b) => b.archive === "queued" || b.archive === "failed",
  ).length;
  const maintAlertCount = dupes.size + checkHits.size + dueRemind.length;
  const isMaintView =
    view === "archive" || view === "dupes" || view === "checks" || view === "reminders";
  const currentLayout = layouts.find(([v]) => v === mode) || layouts[0];
  const CurrentLayoutIcon = currentLayout[1];
  const currentSortLabel = sortOptions.find(([k]) => k === sort)?.[1] || "排序";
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
    setUndoTrash(null);
    setOpenMenu("");
    if (
      id === "archive" ||
      id === "dupes" ||
      id === "checks" ||
      id === "reminders"
    )
      setMaintOpen(true);
  }
  function toggleFolderCollapse(id: string) {
    const next = collapsedFolders.includes(id)
      ? collapsedFolders.filter((x) => x !== id)
      : [...collapsedFolders, id];
    setCollapsedFolders(next);
    localStorage.collapsedFolders = JSON.stringify(next);
  }
  function tree(parent: string | null, depth = 0): React.ReactNode {
    return folders
      .filter((f) => f.parent === parent)
      .map((f) => {
        const hasChildren = folders.some((x) => x.parent === f.id);
        const closed = collapsedFolders.includes(f.id);
        return (
          <React.Fragment key={f.id}>
            <div
              className={"folder-row" + (view === f.id ? " on" : "")}
              style={{ paddingLeft: 4 + depth * 16 }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  className="folder-toggle"
                  aria-label={(closed ? "展开" : "折叠") + f.title}
                  aria-expanded={!closed}
                  onClick={() => toggleFolderCollapse(f.id)}
                >
                  {closed ? <ChevronRight /> : <ChevronDown />}
                </button>
              ) : (
                <span className="folder-spacer" aria-hidden="true" />
              )}
              <button
                {...ops.folder(f)}
                className="folder-item"
                onClick={() => go(f.id)}
              >
                <Folder />
                <span className="truncate">{f.title}</span>
                <small>{active.filter((b) => b.collection === f.id).length}</small>
              </button>
            </div>
            {!closed && tree(f.id, depth + 1)}
          </React.Fragment>
        );
      });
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
      <span>{notice}</span>
      <div className="notice-actions">
        {undoTrash && (
          <button
            type="button"
            className="notice-undo"
            disabled={busy}
            onClick={() => {
              const target = undoTrash;
              run(async () => {
                await api("restore", {
                  id: target.id,
                  version: target.version,
                });
                setUndoTrash(null);
                await refresh();
                say("已恢复书签");
              });
            }}
          >
            撤销
          </button>
        )}
        <button
          aria-label="关闭提示"
          title="关闭提示"
          onClick={() => {
            say("");
            setUndoTrash(null);
          }}
        >
          <X />
        </button>
      </div>
    </div>
  );
  return (
    <div className="shell">
      {ops.overlays}
      {menu && <div className="veil" onClick={() => toggle(false)} />}
      <aside className={menu ? "show" : ""}>
        <div className="brand" title={"CloudBookmark v" + version}>
          <span>
            <BrandMark size={26} />
          </span>
          CloudBookmark
        </div>
        <nav aria-label="书签导航">
          {(
            [
              ["all", "全部书签", Library, active.length, true],
              [
                "stars",
                "星标书签",
                Star,
                active.filter((b) => b.favorite).length,
                false,
              ],
              [
                "none",
                "未分类",
                Inbox,
                active.filter((b) => !b.collection).length,
                false,
              ],
            ] as const
          ).map(([v, t, I, count, alwaysCount]) => (
            <button
              key={v}
              {...(v === "none" ? ops.unsorted : {})}
              className={view === v ? "on" : ""}
              onClick={() => go(v)}
            >
              <I />
              <span>{t}</span>
              {(alwaysCount || count > 0) && <small>{count}</small>}
            </button>
          ))}
          <div className="nav-group-row">
            <button
              type="button"
              className="nav-group-btn"
              aria-expanded={collectionsOpen}
              onClick={() => {
                const next = !collectionsOpen;
                setCollectionsOpen(next);
                localStorage.collectionsOpen = String(next);
              }}
            >
              {collectionsOpen ? <ChevronDown /> : <ChevronRight />}
              <span>合集</span>
            </button>
            <button
              type="button"
              className="nav-group-add"
              title="新建合集"
              aria-label="新建合集"
              onClick={() => {
                toggle(false);
                open({ kind: "folder" });
              }}
            >
              <FolderPlus />
            </button>
          </div>
          {collectionsOpen && tree(null)}
          <button
            type="button"
            className="nav-group-btn"
            aria-expanded={maintOpen || isMaintView}
            onClick={() => setMaintOpen(!(maintOpen || isMaintView))}
          >
            {maintOpen || isMaintView ? <ChevronDown /> : <ChevronRight />}
            <span>维护</span>
            {!(maintOpen || isMaintView) && maintAlertCount > 0 && (
              <span className={"nav-badge" + (dueRemind.length > 0 ? " due" : "")}>
                {maintAlertCount}
              </span>
            )}
          </button>
          {(maintOpen || isMaintView) && (
            <div className="nav-sub">
              <button
                className={view === "archive" ? "on" : ""}
                onClick={() => go("archive")}
              >
                <Archive />
                <span>网页归档</span>
                {archivePending > 0 && <small>{archivePending}</small>}
              </button>
              <button
                className={view === "dupes" ? "on" : ""}
                onClick={() => go("dupes")}
              >
                <Copy />
                <span>重复书签</span>
                {dupes.size > 0 && <span className="nav-badge">{dupes.size}</span>}
              </button>
              <button
                className={view === "checks" ? "on" : ""}
                onClick={() => go("checks")}
              >
                <HeartPulse />
                <span>死链检查</span>
                {checkHits.size > 0 && (
                  <span className="nav-badge">{checkHits.size}</span>
                )}
              </button>
              <button
                className={view === "reminders" ? "on" : ""}
                onClick={() => go("reminders")}
              >
                <Bell />
                <span>到期提醒</span>
                {remindAll.length > 0 && (
                  <span
                    className={
                      "nav-badge" + (dueRemind.length > 0 ? " due" : "")
                    }
                  >
                    {remindAll.length}
                  </span>
                )}
              </button>
            </div>
          )}
          {tags.length > 0 && (
            <>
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
              </section>
            </>
          )}
        </nav>
        <div className="aside-bottom-nav">
          <button
            className={"aside-trash" + (view === "trash" ? " on" : "")}
            onClick={() => go("trash")}
          >
            <Trash2 />
            <span>回收站</span>
            {trashCount > 0 && <small>{trashCount}</small>}
          </button>
        </div>
        <footer>
          <button
            title="设置与数据管理"
            onClick={() => {
              toggle(false);
              setSettingsOpen(true);
            }}
          >
            <Settings />
            <span>设置</span>
          </button>
          <button
            title="退出登录"
            aria-label="退出登录"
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
          <button
            className="mobile"
            title="导航"
            aria-label="导航"
            onClick={() => toggle(true)}
          >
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
            <h1 key={title} className="truncate">{title}</h1>
            {group && (
              <button
                title="编辑合集"
                aria-label="编辑合集"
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
            <div className="toolbar-actions">
              {!maintenance ? (
                <>
                  <div className="menu-wrap">
                    <button
                      type="button"
                      title="显示字段"
                      aria-label="显示字段"
                      aria-haspopup="menu"
                      aria-expanded={openMenu === "fields"}
                      className={"toolbar-btn" + (openMenu === "fields" ? " chosen" : "")}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu(openMenu === "fields" ? "" : "fields");
                      }}
                    >
                      <SlidersHorizontal />
                      <span>筛选</span>
                      <ChevronDown size={14} />
                    </button>
                    {openMenu === "fields" && (
                      <div
                        className="dropdown-menu fields-menu"
                        role="menu"
                        aria-label="显示字段"
                        onClick={(e) => e.stopPropagation()}
                      >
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
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="menu-wrap">
                    <button
                      type="button"
                      className="toolbar-btn"
                      title="排序方式"
                      aria-haspopup="menu"
                      aria-expanded={openMenu === "sort"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu(openMenu === "sort" ? "" : "sort");
                      }}
                    >
                      <ArrowDownWideNarrow />
                      <span>{sort === "default" ? "排序" : currentSortLabel}</span>
                      <ChevronDown size={14} />
                    </button>
                    {openMenu === "sort" && (
                      <div className="dropdown-menu" role="menu" aria-label="排序方式">
                        {sortOptions.map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            role="menuitemradio"
                            aria-checked={sort === key}
                            onClick={() => {
                              setSort(key);
                              localStorage.sort = key;
                              setOpenMenu("");
                            }}
                          >
                            <span>{label}</span>
                            {sort === key && <Check size={15} className="check-mark" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="menu-wrap">
                    <button
                      type="button"
                      className="toolbar-btn"
                      title="切换视图"
                      aria-haspopup="menu"
                      aria-expanded={openMenu === "view"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu(openMenu === "view" ? "" : "view");
                      }}
                    >
                      <CurrentLayoutIcon />
                      <span>{currentLayout[3]}</span>
                      <ChevronDown size={14} />
                    </button>
                    {openMenu === "view" && (
                      <div className="dropdown-menu" role="menu" aria-label="布局视图">
                        {layouts.map(([value, I, label]) => (
                          <button
                            key={value}
                            type="button"
                            role="menuitemradio"
                            aria-checked={mode === value}
                            onClick={() => {
                              layout(value);
                              localStorage.layout = value;
                              setOpenMenu("");
                            }}
                          >
                            <I size={16} />
                            <span>{label}</span>
                            {mode === value && <Check size={15} className="check-mark" />}
                          </button>
                        ))}
                        {visual && (
                          <>
                            <div className="dropdown-sep" />
                            <button
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={covers}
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
                                setOpenMenu("");
                              }}
                            >
                              <Picture size={16} />
                              <span>{covers ? "隐藏外部封面" : "显示外部封面"}</span>
                              {covers && <Check size={15} className="check-mark" />}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="menu-wrap">
                    <button
                      type="button"
                      className="toolbar-btn"
                      title="更多操作"
                      aria-label="更多操作"
                      aria-haspopup="menu"
                      aria-expanded={openMenu === "more"}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenu(openMenu === "more" ? "" : "more");
                      }}
                    >
                      <MoreHorizontal />
                    </button>
                    {openMenu === "more" && (
                      <div className="dropdown-menu" role="menu" aria-label="更多操作">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenu("");
                            run(refresh);
                          }}
                        >
                          <RefreshCw size={16} />
                          <span>刷新书签库</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenMenu("");
                            ops.toggleMode();
                          }}
                        >
                          <CheckSquare size={16} />
                          <span>{ops.mode ? "退出多选" : "多选书签"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="toolbar-btn"
                  title="刷新"
                  aria-label="刷新"
                  onClick={() => run(refresh)}
                >
                  <RefreshCw />
                  <span>刷新</span>
                </button>
              )}
            </div>
          </div>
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
          <div ref={listRef} className={layoutClass}>
            {shown.map((b) => {
              const domain = new URL(b.url).hostname,
                folder = folders.find((f) => f.id === b.collection);
              return (
                <div key={b.id} className="entry" {...ops.entry(b)}>
                  {ops.check(b)}
                  <SiteIcon key={b.url + (b.icon || "")} link={b} />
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
                      title={b.title + "\n" + b.url}
                    >
                      {b.title}
                    </a>
                    {(fields.domain || fields.time || folder || (!visual && fields.tags && b.tags.length > 0)) && (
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
                          <>
                            {(fields.domain || folder) && (
                              <span className="meta-sep" aria-hidden="true">·</span>
                            )}
                            <time>{new Date(b.created).toLocaleDateString("zh-CN")}</time>
                          </>
                        )}
                        {!visual && fields.tags && b.tags.length > 0 && (
                          <span className="meta-tags">
                            {b.tags.map((t) => (
                              <button
                                key={t}
                                type="button"
                                className="tag"
                                onClick={() => filter(tag === t ? "" : t)}
                              >
                                #{t}
                              </button>
                            ))}
                          </span>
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
                    {visual && fields.tags && b.tags.length > 0 && (
                      <div className="meta-tags">
                        {b.tags.map((t) => (
                          <button
                            key={t}
                            type="button"
                            className="tag"
                            onClick={() => filter(tag === t ? "" : t)}
                          >
                            #{t}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="actions">
                    {!b.trashed && (
                      <button
                        title={b.favorite ? "取消星标" : "添加星标"}
                        aria-label={b.favorite ? "取消星标" : "添加星标"}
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
                    <button
                      title="归档与附件"
                      aria-label="归档与附件"
                      onClick={() => tools(b)}
                    >
                      <BookOpen />
                    </button>
                    {!b.trashed && (
                      <button
                        title="编辑书签"
                        aria-label="编辑书签"
                        onClick={() => open({ kind: "link", item: b })}
                      >
                        <Pencil />
                      </button>
                    )}
                    <button
                      disabled={busy}
                      className={!b.trashed ? "trash-btn" : ""}
                      title={b.trashed ? "恢复" : "移至回收站"}
                      aria-label={b.trashed ? "恢复" : "移至回收站"}
                      onClick={() =>
                        run(async () => {
                          await api(b.trashed ? "restore" : "trash", {
                            id: b.id,
                            version: b.version,
                          });
                          await refresh();
                          if (!b.trashed) {
                            setUndoTrash({ id: b.id, version: b.version + 1 });
                            say("已移至回收站");
                          } else {
                            setUndoTrash(null);
                            say("已恢复书签");
                          }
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
          theme={theme}
          onThemeChange={setTheme}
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
