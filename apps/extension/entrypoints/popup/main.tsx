import { WindowTabs, type TabItem } from "./WindowTabs";
import { PanelsTopLeft } from "lucide-react";
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Library,
  Star,
  Inbox,
  Trash2,
  Folder,
  ChevronRight,
  ChevronDown,
  Search,
  ArrowUpRight,
  RefreshCw,
  ArrowDownWideNarrow,
  Rows2,
  Rows3,
  LogOut,
  Pencil,
  RotateCcw,
  X,
  Globe,
  FolderPlus,
  BookmarkPlus,
  Link2,
  Check,
  PanelRight,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from "lucide-react";
import { client, type Tokens } from "../../../../packages/domain/client";
import type { Folder as Group, Link } from "../../../../packages/domain/html";
import {
  accountKey,
  enqueueOp,
  listOps,
  resumeAuthOps,
} from "../../lib/queue";
import "./style.css";
import { useListMotion } from "../../../../packages/motion";
import { BrandMark } from "../../lib/BrandMark";
import { Login403 } from "./Login403";
import { SettingsView } from "../../lib/SettingsView";
import { canonicalUrl } from "../../../../packages/domain/url";
type LibraryData = { links: Link[]; folders: Group[] };
const empty: LibraryData = { links: [], folders: [] };
const browseSystems = [
  ["all", "全部书签", Library],
  ["stars", "星标书签", Star],
  ["none", "未分类", Inbox],
] as const;
const allSystems = [
  ...browseSystems,
  ["trash", "回收站", Trash2],
] as const;
function Icon({ b }: { b: Link }) {
  const [index, set] = useState(0);
  const src = [
    ...new Set(
      [b.icon, new URL(b.url).origin + "/favicon.ico"].filter(Boolean),
    ),
  ][index];
  return src ? (
    <img
      src={src}
      width="20"
      height="20"
      loading="lazy"
      alt=""
      referrerPolicy="no-referrer"
      onError={() => set(index + 1)}
    />
  ) : (
    <Globe />
  );
}
function Popup() {
  const [base, setBase] = useState("http://127.0.0.1:13789"),
    [auth, login] = useState<Tokens | null>(null),
    [ready, init] = useState(false),
    [name, user] = useState(""),
    [lib, set] = useState<LibraryData>(empty),
    [msg, show] = useState(""),
    [undoTrash, setUndoTrash] = useState<{ id: string; version: number } | null>(null),
    [justSavedId, setJustSavedId] = useState<string | null>(null),
    [busy, wait] = useState(false),
    [view, select] = useState("all"),
    [q, search] = useState(""),
    [searchAll, setSearchAll] = useState(false),
    [activeTag, setActiveTag] = useState(""),
    [rail, setRail] = useState(false),
    [collectionsOpen, setCollectionsOpen] = useState(true),
    [collapsed, fold] = useState<string[]>([]),
    [sort, order] = useState("最新收藏"),
    [dense, compact] = useState(false),
    [menu, drop] = useState(""),
    [draft, edit] = useState<Partial<Link> | "folder">(),
    [queueCount, setQueueCount] = useState(0),
    [settingsOpen, setSettingsOpen] = useState(false),
    [loginCode, setLoginCode] = useState(""),
    [activeUrl, setActiveUrl] = useState(""),
    [highlightSaved, setHighlightSaved] = useState(true),
    [dragItem, setDragItem] = useState<{ kind: "link" | "folder"; id: string } | null>(null),
    [dropTarget, setDropTarget] = useState<{ kind: "link" | "folder" | "sys"; id: string; place?: "before" | "after" } | null>(null);
  const [tabs, preview] = useState<{ items: TabItem[]; ignored: number }>();
  async function collectWindow() {
    if (!(await chrome.permissions.request({ permissions: ["tabs"] })))
      throw Error("需要标签页访问权限才能读取当前窗口");
    const all = await chrome.tabs.query({ currentWindow: true });
    const found = new Map<string, TabItem>();
    for (const t of all) {
      if (!t.url || !/^https?:/.test(t.url) || found.has(t.url)) continue;
      const u = new URL(t.url);
      if (!u.username && !u.password)
        found.set(t.url, { title: t.title || t.url, url: t.url });
    }
    if (!found.size) throw Error("当前窗口没有可收藏的网页");
    preview({ items: [...found.values()], ignored: all.length - found.size });
  }
  // Commit the new grid once. Keep the action buttons inside the popup by
  // anchoring the pane at the right edge, even on a mid-animation reversal.
  const pane = useRef<HTMLElement>(null);
  const startWidth = useRef<number | undefined>(undefined);
  function toggleRail() {
    startWidth.current = pane.current?.getBoundingClientRect().width;
    setRail(!rail);
  }
  useLayoutEffect(() => {
    const el = pane.current;
    const width = startWidth.current;
    startWidth.current = undefined;
    if (!el || !width || matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const end = el.getBoundingClientRect().width;
    if (!end || width === end) return;
    const slide = el.animate(
      [{ transform: "scaleX(" + width / end + ")" }, { transform: "none" }],
      { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    return () => slide.cancel();
  }, [rail]);
  const input = useRef<HTMLInputElement>(null);
  const pendingAuth = useRef<Tokens | null>(null);
  const { folders, links } = lib;
  const current = folders.find((f) => f.id === view);
  const title =
    current?.title || allSystems.find(([id]) => id === view)?.[1] || "全部书签";
  const api = useMemo(
    () =>
      client(base, auth, (t) => {
        login(t);
        chrome.storage.local.set({ auth: t });
        if (!t) {
          set(empty);
          edit(undefined);
        }
      }),
    [base, auth],
  );
  useEffect(() => {
    chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    chrome.storage.local
      .get(["base", "auth", "username", "view", "collapsed", "collectionsOpen", "sort", "dense", "highlightSaved", "rail"])
      .then((data: any) => {
        if (data.base) setBase(data.base);
        user(data.username || "");
        select(data.view || "all");
        fold(data.collapsed || []);
        setCollectionsOpen(data.collectionsOpen !== false);
        order(data.sort || "最新收藏");
        compact(!!data.dense);
        setRail(!!data.rail);
        setHighlightSaved(data.highlightSaved !== false);
        login(data.auth || null);
        init(true);
      });
    chrome.tabs
      ?.query({ active: true, currentWindow: true })
      .then(([tab]) => {
        if (tab?.url) setActiveUrl(tab.url);
      })
      .catch(() => {});
    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area !== "local") return;
      if (changes.base?.newValue) setBase(String(changes.base.newValue));
      if ("auth" in changes) {
        const next = (changes.auth.newValue as Tokens | null) || null;
        login((cur) => (next ? (cur ? next : cur) : null));
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);
  useEffect(() => {
    if (ready && auth)
      chrome.storage.local.set({ view, collapsed, collectionsOpen, sort, dense, rail });
  }, [ready, auth, view, collapsed, collectionsOpen, sort, dense, rail]);
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    drop("");
    show("");
    wait(true);
    try {
      await fn();
    } catch (e: any) {
      if (e?.code) setLoginCode(String(e.code));
      show(
        e.message === "Failed to fetch"
          ? "无法连接书签服务，请检查服务器地址和运行状态"
          : e.message,
      );
    } finally {
      wait(false);
    }
  }
  async function refreshQueueCount(b = base, u = name) {
    try {
      const ops = await listOps(accountKey(b, u));
      setQueueCount(ops.length);
    } catch {
      setQueueCount(0);
    }
  }
  async function load(next = view) {
    const data: LibraryData = await api("library");
    set(data);
    void chrome.storage.local.set({
      libraryCache: {
        base,
        username: name,
        links: data.links.map((l) => ({
          title: l.title,
          url: l.url,
          tags: l.tags,
          trashed: l.trashed,
        })),
      },
    });
    void refreshQueueCount();
    if (
      !allSystems.some(([k]) => k === next) &&
      !data.folders.some((f) => f.id === next)
    )
      next = "all";
    select(next);
    return data;
  }
  useEffect(() => {
    if (auth) {
      run(async () => {
        const data = await load();
        const { pending } = (await chrome.storage.session.get("pending")) as {
          pending?: {
            created: number;
            url?: string;
            title?: string;
            note?: string;
          };
        };
        if (!pending) return;
        await chrome.storage.session.remove("pending");
        if (Date.now() - pending.created > 120000) return;
        if (!pending.url || !/^https?:/.test(pending.url))
          throw Error("仅支持 HTTP 或 HTTPS 网页");
        const existing = data.links.find(
          (b) => b.url === pending.url && !b.trashed,
        );
        edit(
          existing
            ? {
                ...existing,
                note: [existing.note, pending.note].filter(Boolean).join("\n"),
              }
            : {
                title: pending.title || pending.url,
                url: pending.url,
                note: pending.note,
                collection: data.folders.find((f) => f.id === view)?.id,
              },
        );
        if (existing) show("此页面已收藏，可直接编辑");
      });
      input.current?.focus();
    }
  }, [!!auth]);
  function go(id: string) {
    select(id);
    search("");
    setSearchAll(false);
    setActiveTag("");
    show("");
    setUndoTrash(null);
    setJustSavedId(null);
    drop("");
    document.querySelector(".results")?.scrollTo(0, 0);
  }
  function path(f: Group): string {
    const p = folders.find((a) => a.id === f.parent);
    return (p ? path(p) + " / " : "") + f.title;
  }
  const counts = new Map<string, number>();
  for (const b of links) {
    if (b.trashed) {
      counts.set("trash", (counts.get("trash") || 0) + 1);
    } else {
      counts.set("all", (counts.get("all") || 0) + 1);
      if (b.favorite) counts.set("stars", (counts.get("stars") || 0) + 1);
      const col = b.collection || "none";
      counts.set(col, (counts.get(col) || 0) + 1);
    }
  }
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const inScopedView = view !== "all" && view !== "trash";
  const rows = links.filter((b) => {
    const inScope =
      q.trim() && searchAll && inScopedView
        ? !b.trashed
        : view === "trash"
          ? !!b.trashed
          : view === "stars"
            ? !b.trashed && !!b.favorite
            : !b.trashed &&
              (view === "all" || (b.collection || "none") === view);
    if (!inScope) return false;
    if (activeTag && !b.tags.includes(activeTag)) return false;
    if (!words.length) return true;
    return words.every((w) =>
      [b.title, b.url, b.note, ...b.tags].join(" ").toLowerCase().includes(w),
    );
  });
  if (sort === "最新收藏")
    rows.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  if (sort === "最早收藏")
    rows.sort((a, b) => Date.parse(a.created) - Date.parse(b.created));
  if (sort === "按标题")
    rows.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
  if (sort === "按网站")
    rows.sort((a, b) =>
      new URL(a.url).hostname.localeCompare(new URL(b.url).hostname),
    );
  const listRef = useListMotion(rows, String(dense), view + ":" + activeTag);
  const currentSaved = useMemo(() => {
    if (!highlightSaved || !activeUrl || !/^https?:/.test(activeUrl))
      return false;
    const key = canonicalUrl(activeUrl);
    return links.some(
      (b) => !b.trashed && (b.url === activeUrl || (key && canonicalUrl(b.url) === key)),
    );
  }, [highlightSaved, activeUrl, links]);

  function tree(parent: string | null, depth = 0): React.ReactNode {
    return folders
      .filter((f) => f.parent === parent)
      .map((f) => {
        const children = folders.some((x) => x.parent === f.id),
          closed = collapsed.includes(f.id);
        const isOver = dropTarget?.kind === "folder" && dropTarget.id === f.id;
        return (
          <React.Fragment key={f.id}>
            <div
              draggable
              className={
                "folder " +
                (view === f.id ? "selected " : "") +
                (dragItem?.kind === "folder" && dragItem.id === f.id ? "dragging " : "") +
                (isOver ? "drop-over" : "")
              }
              style={{ paddingLeft: depth * 20 }}
              onDragStart={(e) => {
                e.stopPropagation();
                setDragItem({ kind: "folder", id: f.id });
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                setDragItem(null);
                setDropTarget(null);
              }}
              onDragOver={(e) => {
                if (!dragItem || dragItem.id === f.id) return;
                e.preventDefault();
                setDropTarget({ kind: "folder", id: f.id });
              }}
              onDrop={(e) => {
                e.preventDefault();
                const src = dragItem;
                setDragItem(null);
                setDropTarget(null);
                if (!src || src.id === f.id) return;
                if (src.kind === "link") {
                  const link = links.find((x) => x.id === src.id);
                  if (!link) return;
                  run(async () => {
                    await api("bookmarks", { ...link, collection: f.id });
                    await load();
                    show("已移动到 " + f.title);
                  });
                } else {
                  run(async () => {
                    await api("arrange", { id: src.id, target: f.id, place: "after" });
                    await load();
                    show("合集顺序已更新");
                  });
                }
              }}
            >
              {children ? (
                <button
                  className="toggle"
                  aria-label={(closed ? "展开" : "折叠") + f.title}
                  aria-expanded={!closed}
                  onClick={() =>
                    fold(
                      closed
                        ? collapsed.filter((k) => k !== f.id)
                        : [...collapsed, f.id],
                    )
                  }
                >
                  {closed ? <ChevronRight /> : <ChevronDown />}
                </button>
              ) : (
                <i />
              )}
              <button
                className="nav"
                aria-pressed={view === f.id}
                onClick={() => go(f.id)}
              >
                <Folder fill={view === f.id ? "currentColor" : "none"} />
                <span>{f.title}</span>
                <small>{counts.get(f.id) || 0}</small>
              </button>
            </div>
            {!closed && tree(f.id, depth + 1)}
          </React.Fragment>
        );
      });
  }
  function addTab() {
    run(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.url || !/^https?:/.test(tab.url))
        throw Error("当前页面无法收藏，请打开普通网页或手动输入网址");
      setActiveUrl(tab.url);
      const key = canonicalUrl(tab.url);
      const existing = links.find(
        (b) =>
          !b.trashed &&
          (b.url === tab.url || (key && canonicalUrl(b.url) === key)),
      );
      if (existing) {
        edit(existing);
        return;
      }
      const targetCollection = current?.id;
      const payload = {
        title: tab.title || tab.url,
        url: tab.url,
        collection: targetCollection,
        tags: [] as string[],
      };
      let saved: any;
      try {
        saved = await api("bookmarks", payload);
      } catch (e: any) {
        if (!e?.status || e?.message === "Failed to fetch") {
          await enqueueOp({
            accountKey: accountKey(base, name),
            path: "bookmarks",
            body: payload,
          });
          chrome.alarms?.create("cb-queue-flush", { delayInMinutes: 1 });
          await refreshQueueCount();
          show("网络不可用，已加入离线队列，恢复后自动同步");
          return;
        }
        throw e;
      }
      setUndoTrash(null);
      setJustSavedId(saved?.id || null);
      await load(targetCollection || view);
      document.querySelector(".results")?.scrollTo(0, 0);
      show("已收藏到 " + (current?.title || "未分类"));
    });
  }
  function message() {
    const savedLink = justSavedId
      ? links.find((x) => x.id === justSavedId && !x.trashed)
      : undefined;
    return (
      msg && (
        <div role="status">
          <span>{msg}</span>
          <div className="status-actions">
            {savedLink && (
              <button
                type="button"
                className="status-undo"
                disabled={busy}
                onClick={() => {
                  setJustSavedId(null);
                  show("");
                  edit(savedLink);
                }}
              >
                编辑
              </button>
            )}
            {undoTrash && (
              <button
                type="button"
                className="status-undo"
                disabled={busy}
                onClick={() => {
                  const target = undoTrash;
                  run(async () => {
                    await api("restore", {
                      id: target.id,
                      version: target.version,
                    });
                    setUndoTrash(null);
                    await load();
                    show("已恢复书签");
                  });
                }}
              >
                撤销
              </button>
            )}
            <button
              type="button"
              title="关闭提示"
              aria-label="关闭提示"
              onClick={() => {
                show("");
                setUndoTrash(null);
                setJustSavedId(null);
              }}
            >
              <X />
            </button>
          </div>
        </div>
      )
    );
  }
  function close() {
    edit(undefined);
    show("");
  }
  if (!ready) return <div className="login">正在启动…</div>;
  if (!auth)
    return (
      <Login403
        base={base}
        onBaseChange={setBase}
        defaultUsername={name}
        error={msg}
        errorCode={loginCode}
        busy={busy}
        onSubmit={async (cred) => {
          setLoginCode("");
          let succeeded = false;
          await run(async () => {
            const url = new URL(cred.base.trim());
            if (
              url.origin !== cred.base.trim().replace(/\/$/, "") ||
              !(
                url.protocol === "https:" ||
                (url.protocol === "http:" &&
                  ["localhost", "127.0.0.1"].includes(url.hostname))
              )
            )
              throw Error("请输入 HTTPS 服务地址或本机 HTTP 地址");
            if (
              !(await chrome.permissions.request({
                origins: [url.origin + "/*"],
              }))
            )
              throw Error("需要授权访问书签服务器");
            const t = await api("login", {
              username: cred.username,
              password: cred.password,
              ...(cred.totp ? { totp: cred.totp } : {}),
            });
            await chrome.storage.local.set({
              auth: t,
              base: url.origin,
              username: cred.username,
            });
            user(cred.username);
            setBase(url.origin);
            await resumeAuthOps(
              accountKey(url.origin, cred.username),
            ).catch(() => {});
            void chrome.runtime
              .sendMessage({ type: "cb:queue-flush" })
              .catch(() => {});
            pendingAuth.current = t;
            succeeded = true;
          });
          return succeeded;
        }}
        onDone={() => {
          if (pendingAuth.current) {
            const t = pendingAuth.current;
            pendingAuth.current = null;
            login(t);
          }
        }}
      />
    );
  if (settingsOpen) {
    return (
      <SettingsView
        mode="popup"
        onBack={() => {
          setSettingsOpen(false);
          void chrome.storage.local
            .get(["highlightSaved", "base"])
            .then((d: any) => {
              setHighlightSaved(d.highlightSaved !== false);
              if (d.base) setBase(d.base);
            });
          void run(() => load());
        }}
      />
    );
  }
  return (
    <div
      className={"app" + (rail ? " rail" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && menu) {
          e.preventDefault();
          drop("");
        }
      }}
      onClick={() => drop("")}
    >
      <aside>
        <header>
          <strong title="CloudBookmark">
            <BrandMark size={18} />
            {!rail && "CloudBookmark"}
          </strong>
          {!rail && (
            <button
              title="折叠侧边栏"
              aria-label="折叠侧边栏"
              onClick={toggleRail}
            >
              <PanelLeftClose />
            </button>
          )}
        </header>
        <nav aria-label="书签导航">
          {rail && (
            <button
              className="nav"
              title="展开侧边栏"
              aria-label="展开侧边栏"
              onClick={toggleRail}
            >
              <PanelLeftOpen />
            </button>
          )}
          {browseSystems.map(([id, label, I]) => {
            const count = counts.get(id) || 0;
            return (
              <button
                className={"nav " + (view === id ? "selected" : "")}
                key={id}
                title={label}
                aria-label={label}
                aria-pressed={view === id}
                onClick={() => go(id)}
              >
                <I />
                {!rail && <span>{label}</span>}
                {!rail && (id === "all" || count > 0) && <small>{count}</small>}
              </button>
            );
          })}
          {!rail && (
            <>
              <div className="section-head">
                <button
                  type="button"
                  className="section-toggle"
                  aria-expanded={collectionsOpen}
                  onClick={() => setCollectionsOpen(!collectionsOpen)}
                >
                  {collectionsOpen ? <ChevronDown /> : <ChevronRight />}
                  <span>合集</span>
                </button>
                <button
                  title="新建合集"
                  aria-label="新建合集"
                  onClick={() => edit("folder")}
                >
                  <FolderPlus />
                </button>
              </div>
              {collectionsOpen && tree(null)}
            </>
          )}
        </nav>
        <div className="aside-bottom">
          <button
            className={"nav " + (view === "trash" ? "selected" : "")}
            title="回收站"
            aria-label="回收站"
            aria-pressed={view === "trash"}
            onClick={() => go("trash")}
          >
            <Trash2 />
            {!rail && <span>回收站</span>}
            {!rail && (counts.get("trash") || 0) > 0 && (
              <small>{counts.get("trash")}</small>
            )}
          </button>
        </div>
        <footer>
          {rail ? (
            <button
              title="选项"
              aria-label="选项"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings />
            </button>
          ) : (
            <>
              <a
                href={base.replace(/\/$/, "") + "/"}
                title={base.replace(/\/$/, "") + "/"}
                aria-label="打开网页版"
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  void chrome.storage.local.get("base").then((data: any) => {
                    const target =
                      String(data.base || base).replace(/\/$/, "") + "/";
                    void chrome.tabs.create({ url: target });
                  });
                }}
              >
                网页版 <ArrowUpRight />
              </a>
              <div className="footer-icons">
                <button
                  title="侧栏与批注"
                  aria-label="侧栏与批注"
                  onClick={async () => {
                    try {
                      const [tab] = await chrome.tabs.query({
                        active: true,
                        currentWindow: true,
                      });
                      if (
                        chrome.sidePanel?.open &&
                        tab?.windowId !== undefined
                      ) {
                        await chrome.sidePanel.open({ windowId: tab.windowId });
                        window.close();
                        return;
                      }
                    } catch {}
                    await chrome.windows.create({
                      url: chrome.runtime.getURL("sidepanel.html"),
                      type: "popup",
                      width: 420,
                      height: 700,
                    });
                  }}
                >
                  <PanelRight />
                </button>
                <button
                  title="选项"
                  aria-label="选项"
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings />
                </button>
                <button
                  title="退出登录"
                  aria-label="退出登录"
                  onClick={() =>
                    run(async () => {
                      try {
                        await api("logout", {});
                      } finally {
                        await chrome.storage.local.remove([
                          "auth",
                          "view",
                          "collapsed",
                        ]);
                        login(null);
                        set(empty);
                        go("all");
                        fold([]);
                      }
                    })
                  }
                >
                  <LogOut />
                </button>
              </div>
            </>
          )}
        </footer>
      </aside>
      <main ref={pane}>
        <header>
          <div className="search">
            <Search />
            <input
              type="search"
              ref={input}
              aria-label="搜索书签"
              placeholder={
                searchAll && inScopedView ? "搜索全部书签" : "搜索" + title
              }
              value={q}
              onChange={(e) => {
                search(e.target.value);
                document.querySelector(".results")?.scrollTo(0, 0);
              }}
            />
            {inScopedView && (
              <button
                type="button"
                className={"scope-btn" + (searchAll ? " on" : "")}
                title={
                  searchAll
                    ? "当前搜索全部书签，点击切回仅搜当前视图"
                    : "当前仅搜当前视图，点击切换搜索全部书签"
                }
                onClick={() => setSearchAll(!searchAll)}
              >
                {searchAll ? "全部" : "当前"}
              </button>
            )}
          </div>
          <button
            title="刷新"
            aria-label="刷新"
            disabled={busy}
            onClick={() => run(() => load())}
          >
            <RefreshCw />
          </button>
          <div className="split">
            <button
              className="gold"
              title={currentSaved ? "当前页面已收藏（点击编辑）" : "收藏当前页"}
              disabled={busy}
              onClick={addTab}
            >
              {currentSaved ? <Check size={15} /> : <BookmarkPlus size={15} />}
              <span>{currentSaved ? "已收藏" : "收藏此页"}</span>
            </button>
            <button
              className="gold"
              title="更多添加方式"
              aria-label="更多添加方式"
              onClick={(e) => {
                e.stopPropagation();
                drop(menu === "add" ? "" : "add");
              }}
            >
              <ChevronDown />
            </button>
            {menu === "add" && (
              <section>
                <button onClick={addTab}>
                  <BookmarkPlus />
                  收藏当前页
                </button>
                <button onClick={() => run(collectWindow)}>
                  <PanelsTopLeft />
                  收藏当前窗口
                </button>
                <button onClick={() => edit({ collection: current?.id })}>
                  <Link2 />
                  手动添加网址
                </button>
                <button onClick={() => edit("folder")}>
                  <FolderPlus />
                  新建合集
                </button>
              </section>
            )}
          </div>
        </header>
        <div className="bar">
          <h2>{title}</h2>
          <small>{rows.length} 条</small>
          {activeTag && (
            <button
              type="button"
              className="active-tag-chip"
              title="清除标签筛选"
              onClick={() => setActiveTag("")}
            >
              #{activeTag}
              <X />
            </button>
          )}
          {queueCount > 0 && (
            <button
              title="离线队列"
              style={{
                fontSize: 11,
                padding: "2px 7px",
                minHeight: 22,
                background: "var(--accent-soft)",
                color: "var(--accent-text)",
              }}
              onClick={() =>
                run(async () => {
                  const resp = (await chrome.runtime.sendMessage({
                    type: "cb:queue-flush",
                  })) as { sent?: number; ops?: unknown[] };
                  const left = resp?.ops?.length || 0;
                  setQueueCount(left);
                  show(
                    left
                      ? `已同步 ${resp?.sent || 0} 条，仍有 ${left} 条待处理`
                      : `已同步 ${resp?.sent || 0} 条离线操作`,
                  );
                })
              }
            >
              离线 {queueCount}
            </button>
          )}
          <div className="sort">
            <button
              title="排序"
              aria-label="排序"
              onClick={(e) => {
                e.stopPropagation();
                drop(menu === "sort" ? "" : "sort");
              }}
            >
              <ArrowDownWideNarrow />
            </button>
            {menu === "sort" && (
              <section>
                {["最新收藏", "最早收藏", "默认顺序", "按标题", "按网站"].map((s) => (
                  <button key={s} onClick={() => order(s)}>
                    {s}
                    {sort === s && <Check />}
                  </button>
                ))}
              </section>
            )}
          </div>
          <button
            aria-pressed={dense}
            title={dense ? "切换到标准列表" : "切换到紧凑列表"}
            aria-label={dense ? "切换到标准列表" : "切换到紧凑列表"}
            onClick={() => compact(!dense)}
          >
            {dense ? <Rows2 /> : <Rows3 />}
          </button>
        </div>
        {!draft && !tabs && message()}
        <div ref={listRef} className={"results " + (dense ? "dense" : "")}>
          {rows.map((b) => {
            const isOver = dropTarget?.kind === "link" && dropTarget.id === b.id;
            return (
            <div
              key={b.id}
              draggable={!b.trashed}
              className={
                "row " +
                (dragItem?.kind === "link" && dragItem.id === b.id ? "dragging " : "") +
                (isOver ? (dropTarget.place === "after" ? "drop-after" : "drop-before") : "")
              }
              onDragStart={(e) => {
                setDragItem({ kind: "link", id: b.id });
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                setDragItem(null);
                setDropTarget(null);
              }}
              onDragOver={(e) => {
                if (!dragItem || dragItem.kind !== "link" || dragItem.id === b.id) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const place = e.clientY > rect.top + rect.height / 2 ? "after" : "before";
                setDropTarget({ kind: "link", id: b.id, place });
              }}
              onDrop={(e) => {
                e.preventDefault();
                const src = dragItem;
                const place = dropTarget?.place || "before";
                setDragItem(null);
                setDropTarget(null);
                if (!src || src.kind !== "link" || src.id === b.id) return;
                const ids = rows.map((r) => r.id);
                const from = ids.indexOf(src.id);
                const to = ids.indexOf(b.id);
                if (from < 0 || to < 0 || from === to) return;
                ids.splice(from, 1);
                const insertAt = ids.indexOf(b.id) + (place === "after" ? 1 : 0);
                ids.splice(insertAt, 0, src.id);
                run(async () => {
                  await api("arrange-bookmarks", { ids });
                  order("默认顺序");
                  await load();
                  show("书签顺序已更新");
                });
              }}
            >
              <a
                href={b.url}
                target="_blank"
                rel="noreferrer"
                title={b.title + "\n" + b.url}
              >
                <Icon b={b} />
                <div>
                  <strong title={b.title}>{b.title}</strong>
                  <div className="row-meta">
                    <span className="meta-host">{new URL(b.url).host}</span>
                    <span className="meta-dot" aria-hidden="true">·</span>
                    <span className="meta-date">
                      {new Date(b.created).toLocaleDateString("zh-CN")}
                    </span>
                    {b.tags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className="tag-pill"
                        title={"筛选标签 #" + t}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setActiveTag(activeTag === t ? "" : t);
                        }}
                      >
                        #{t}
                      </button>
                    ))}
                  </div>
                </div>
              </a>
              <div className="row-actions">
                {!b.trashed && (
                  <button
                    className={b.favorite ? "starred" : ""}
                    title={b.favorite ? "取消星标" : "添加星标"}
                    aria-label={b.favorite ? "取消星标" : "添加星标"}
                    aria-pressed={!!b.favorite}
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api("star", {
                          id: b.id,
                          version: b.version,
                          favorite: !b.favorite,
                        });
                        await load();
                      })
                    }
                  >
                    <Star fill={b.favorite ? "currentColor" : "none"} />
                  </button>
                )}
                {!b.trashed && (
                  <button
                    title="编辑书签"
                    aria-label="编辑书签"
                    onClick={() => edit(b)}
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
                      await load();
                      if (!b.trashed) {
                        setUndoTrash({ id: b.id, version: b.version + 1 });
                        show("已移至回收站");
                      } else {
                        setUndoTrash(null);
                        show("已恢复书签");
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
          {!rows.length && (
            <p>
              {busy
                ? "正在加载…"
                : q || activeTag
                  ? "没有匹配的书签"
                  : view === "stars"
                    ? "还没有星标书签"
                    : view === "trash"
                      ? "回收站为空"
                      : "暂无书签"}
            </p>
          )}
        </div>
      </main>
      {tabs && (
        <WindowTabs
          tabs={tabs.items}
          ignored={tabs.ignored}
          folders={folders}
          path={path}
          current={current?.id}
          busy={busy}
          error={msg}
          cancel={() => {
            preview(undefined);
            show("");
          }}
          submit={(items, id) =>
            run(async () => {
              const result = await api("save-tabs", {
                tabs: items,
                collection: id,
              });
              preview(undefined);
              go(id || "none");
              await load(id || "none");
              show(
                "已收藏 " +
                  result.count +
                  " 个页面，跳过 " +
                  result.skipped +
                  " 个重复网址",
              );
            })
          }
        />
      )}
      {draft && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = Object.fromEntries(
                new FormData(e.currentTarget),
              ) as Record<string, string>;
              run(async () => {
                const folder = draft === "folder";
                const payload = {
                  ...v,
                  id: folder ? undefined : draft.id,
                  version: folder ? undefined : draft.version,
                  tags: folder ? undefined : v.tags.split(/[,，]/),
                };
                let result: any;
                try {
                  result = folder
                    ? await api("collections", {
                        title: v.title,
                        parent: v.collection,
                      })
                    : await api("bookmarks", payload);
                } catch (e: any) {
                  if (
                    !folder &&
                    (!e?.status || e?.message === "Failed to fetch")
                  ) {
                    await enqueueOp({
                      accountKey: accountKey(base, name),
                      path: "bookmarks",
                      body: payload,
                    });
                    chrome.alarms?.create("cb-queue-flush", {
                      delayInMinutes: 1,
                    });
                    await refreshQueueCount();
                    close();
                    show("网络不可用，已加入离线队列，恢复后自动同步");
                    return;
                  }
                  if (e?.status === 409) {
                    throw Error(e.message || "书签已变动，请刷新后重试");
                  }
                  throw e;
                }
                const next = folder ? result.id : v.collection || "none";
                close();
                go(next);
                await load(next);
                show(
                  folder
                    ? "合集已创建"
                    : draft.id
                      ? "更改已保存"
                      : "书签已保存",
                );
              });
            }}
          >
            <header>
              <h2>
                {draft === "folder"
                  ? "新建合集"
                  : draft.id
                    ? "编辑书签"
                    : "添加书签"}
              </h2>
              <button type="button" title="关闭" onClick={close}>
                <X />
              </button>
            </header>
            {message()}
            {draft !== "folder" && (
              <label>
                网址
                <input
                  name="url"
                  type="url"
                  required
                  defaultValue={draft.url}
                  placeholder="https://"
                />
              </label>
            )}
            <label>
              {draft === "folder" ? "合集名称" : "标题"}
              <input
                name="title"
                required={draft === "folder"}
                defaultValue={draft === "folder" ? "" : draft.title}
              />
            </label>
            <label>
              {draft === "folder" ? "上级合集" : "合集"}
              <select
                name="collection"
                defaultValue={
                  (draft === "folder" ? current?.id : draft.collection) || ""
                }
              >
                <option value="">
                  {draft === "folder" ? "顶层" : "未分类"}
                </option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {path(f)}
                  </option>
                ))}
              </select>
            </label>
            {draft !== "folder" && (
              <>
                <label>
                  标签
                  <input
                    name="tags"
                    placeholder="用逗号分隔"
                    defaultValue={draft.tags?.join(", ")}
                  />
                </label>
                <label>
                  笔记
                  <textarea name="note" defaultValue={draft.note} />
                </label>
              </>
            )}
            <footer>
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="gold" disabled={busy}>
                {draft === "folder"
                  ? "创建合集"
                  : draft.id
                    ? "保存更改"
                    : "保存书签"}
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Popup />);
