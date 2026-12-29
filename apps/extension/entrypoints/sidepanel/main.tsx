import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { RefreshCw, Settings, Trash2 } from "lucide-react";
import { BrandMark } from "../../lib/BrandMark";
import { type Tokens } from "../../../../packages/domain/client";
import type { Anchor, AnchorState, HighlightColor } from "../../../../packages/domain/annotations";
import { accountKey } from "../../lib/queue";
import { OfflineStatus, useLibrary } from "../../lib/useLibrary";
import "./style.css";
import "../../../../packages/motion";

type AnnotationItem = {
  id: string;
  body: string;
  version: number;
};

type HighlightItem = {
  id: string;
  exact: string;
  prefix: string;
  suffix: string;
  start_offset: number;
  end_offset: number;
  color: HighlightColor;
  annotations: AnnotationItem[];
};

const STATE_LABEL: Record<AnchorState, string> = {
  exact: "已定位",
  moved: "已移动",
  ambiguous: "待重新定位",
  missing: "待重新定位",
};

function SidePanel() {
  const [tab, setTab] = useState<"annotations" | "library">("annotations");
  const [base, setBase] = useState("http://127.0.0.1:13789");
  const [auth, setAuth] = useState<Tokens | null>(null);
  const [activeTab, setActiveTab] = useState<chrome.tabs.Tab | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [highlights, setHighlights] = useState<HighlightItem[]>([]);
  const [states, setStates] = useState<Record<string, AnchorState>>({});
  const [username, setUsername] = useState("");
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState("default");
  const acct = auth && username ? accountKey(base, username) : "";
  const library = useLibrary(tab === "library" ? acct : "");
  const links = library.links.filter((b) => !b.trashed);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");
  const [noteFor, setNoteFor] = useState<string>("");
  const [noteText, setNoteText] = useState("");

  async function loadPage() {
    setMsg("");
    const data = (await chrome.storage.local.get([
      "base", "username",
      "auth",
      "authorizedOrigins",
    ])) as {
      base?: string; username?: string;
      auth?: Tokens | null;
      authorizedOrigins?: string[];
    };
    const nextBase = (data.base || "http://127.0.0.1:13789").replace(/\/$/, "");
    setBase(nextBase);
    setUsername(data.username || "");
    setAuth(data.auth || null);

    const [cur] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    setActiveTab(cur || null);

    if (!cur?.url || !/^https?:\/\//i.test(cur.url)) {
      setAuthorized(false);
      setHighlights([]);
      setStates({});
      return;
    }

    const origin = new URL(cur.url).origin;
    const permOk = await chrome.permissions
      .contains({ origins: [origin + "/*"] })
      .catch(() => false);
    const isAuthOrigin = !!data.authorizedOrigins?.includes(origin) && permOk;
    setAuthorized(isAuthOrigin);

    if (!data.auth) {
      setHighlights([]);
      return;
    }

    try {
      const resp = (await chrome.runtime.sendMessage({
        type: "cb:page-lookup",
        url: cur.url,
      })) as { ok?: boolean; highlights?: HighlightItem[]; error?: string };
      if (resp?.ok) {
        setHighlights(resp.highlights || []);
      } else {
        setMsg(resp?.error || "读取当前页批注失败");
      }
      if (cur.id !== undefined) {
        const st = (await chrome.tabs
          .sendMessage(cur.id, { type: "cb:get-anchor-states" })
          .catch(() => null)) as { states?: Record<string, AnchorState> } | null;
        if (st?.states) setStates(st.states);
      }
    } catch (e: any) {
      setMsg(e?.message || "读取失败");
    }
  }

  useEffect(() => {
    void loadPage();
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && (changes.auth || changes.username || changes.base)) {
        setHighlights([]);
        void loadPage();
      }
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);
  useEffect(() => { setTag(""); setFolder(""); setQ(""); }, [acct]);

  async function authorizeOrigin() {
    if (!activeTab?.url || !/^https?:\/\//i.test(activeTab.url)) return;
    const origin = new URL(activeTab.url).origin;
    const ok = await chrome.permissions.request({ origins: [origin + "/*"] });
    if (!ok) {
      setMsg("未授予此站点的脚本权限");
      return;
    }
    const { authorizedOrigins } = (await chrome.storage.local.get(
      "authorizedOrigins",
    )) as { authorizedOrigins?: string[] };
    const next = [...new Set([...(authorizedOrigins || []), origin])];
    await chrome.storage.local.set({ authorizedOrigins: next });
    setAuthorized(true);
    if (activeTab.id !== undefined) {
      await chrome.runtime.sendMessage({
        type: "cb:inject-highlighter",
        tabId: activeTab.id,
      });
    }
    await loadPage();
    setMsg("已授权在此站点启用划线");
  }

  async function scrollTo(id: string) {
    if (activeTab?.id === undefined) return;
    await chrome.tabs
      .sendMessage(activeTab.id, { type: "cb:scroll-to-highlight", id })
      .catch(() => setMsg("请先授权并刷新当前网页"));
  }

  async function rebind(h: HighlightItem) {
    if (activeTab?.id === undefined) return;
    const st = (await chrome.tabs
      .sendMessage(activeTab.id, { type: "cb:get-anchor-states" })
      .catch(() => null)) as { selection?: Anchor | null } | null;
    if (!st?.selection) {
      setMsg("请先在网页中选中需要重新绑定的文字");
      return;
    }
    const resp = (await chrome.runtime.sendMessage({
      type: "cb:page-rebind-highlight",
      id: h.id,
      anchor: st.selection,
      color: h.color,
    })) as { ok?: boolean; error?: string };
    if (!resp?.ok) {
      setMsg(resp?.error || "重新绑定失败");
      return;
    }
    await chrome.tabs
      .sendMessage(activeTab.id, { type: "cb:refresh-highlights" })
      .catch(() => {});
    await loadPage();
    setMsg("已重新绑定高亮位置");
  }

  async function addAnnotation(highlightId: string) {
    const body = noteText.trim();
    if (!body) return;
    const resp = (await chrome.runtime.sendMessage({
      type: "cb:page-annotate",
      highlight: highlightId,
      body,
    })) as { ok?: boolean; error?: string };
    if (!resp?.ok) {
      setMsg(resp?.error || "添加批注失败");
      return;
    }
    setNoteText("");
    setNoteFor("");
    await loadPage();
  }

  async function removeHighlight(id: string) {
    const resp = (await chrome.runtime.sendMessage({
      type: "cb:page-remove-highlight",
      id,
    })) as { ok?: boolean; error?: string };
    if (!resp?.ok) {
      setMsg(resp?.error || "删除高亮失败");
      return;
    }
    if (activeTab?.id !== undefined) {
      await chrome.tabs
        .sendMessage(activeTab.id, { type: "cb:refresh-highlights" })
        .catch(() => {});
    }
    await loadPage();
  }

  async function removeAnnotation(id: string, version: number) {
    const resp = (await chrome.runtime.sendMessage({
      type: "cb:page-remove-annotation",
      id,
      version,
    })) as { ok?: boolean; error?: string };
    if (!resp?.ok) {
      setMsg(resp?.error || "删除批注失败");
      return;
    }
    await loadPage();
  }

  const isHttp = !!activeTab?.url && /^https?:\/\//i.test(activeTab.url);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  function options(parent: string | null, level = 0): React.ReactNode {
    return library.folders.filter((f) => f.parent === parent).map((f) => (
      <React.Fragment key={f.id}>
        <option value={f.id}>{"　".repeat(level)}{f.title}</option>
        {options(f.id, level + 1)}
      </React.Fragment>
    ));
  }
  const filteredLinks = links.filter((b) =>
    (!folder || folder === (b.collection || "none")) && (!tag || b.tags.includes(tag)) &&
    words.every((w) =>
      [b.title, b.url, b.note, ...(b.tags || [])]
        .join(" ")
        .toLowerCase()
        .includes(w),
    ),
  );

  if (sort === "title") filteredLinks.sort((a,b) => a.title.localeCompare(b.title, "zh-CN"));
  if (sort === "latest") filteredLinks.sort((a,b) => Date.parse(b.created) - Date.parse(a.created));
  return (
    <div className="sp">
      <div className="sp-head">
        <strong>
          <BrandMark size={16} />
          CloudBookmark 侧栏
        </strong>
        <div className="sp-actions">
          <button
            className="sp-btn small"
            title="刷新"
            onClick={() => (tab === "annotations" ? loadPage() : library.refresh())}
          >
            <RefreshCw size={14} />
          </button>
          <button
            className="sp-btn small"
            title="选项"
            onClick={() => chrome.runtime.openOptionsPage()}
          >
            <Settings size={14} />
          </button>
        </div>
      </div>
      <div className="sp-tabs">
        <button
          className={tab === "annotations" ? "active" : ""}
          onClick={() => setTab("annotations")}
        >
          当前页批注
        </button>
        <button
          className={tab === "library" ? "active" : ""}
          onClick={() => setTab("library")}
        >
          书签浏览
        </button>
      </div>
      <div key={tab} className="sp-body">
        {tab === "annotations" && msg && <div className="sp-msg">{msg}</div>}
        {tab === "annotations" ? (
          <>
            {!auth && (
              <div className="sp-msg">请先在扩展弹窗中登录 CloudBookmark</div>
            )}
            {!isHttp ? (
              <div className="sp-card">
                <p className="sp-muted">
                  浏览器内部页面不支持网页划线，可在管理端归档阅读器中批注
                </p>
              </div>
            ) : (
              <>
                <div className="sp-card">
                  <strong>{activeTab?.title || activeTab?.url}</strong>
                  <p className="sp-muted">{activeTab?.url}</p>
                  {!authorized && (
                    <button
                      className="sp-btn gold"
                      onClick={() => void authorizeOrigin()}
                    >
                      授权在此站点启用划线
                    </button>
                  )}
                </div>
                {highlights.map((h) => {
                  const st = states[h.id] || "exact";
                  const needRebind = st === "ambiguous" || st === "missing";
                  return (
                    <div className="sp-card" key={h.id}>
                      <div className="sp-meta">
                        <span className={"sp-badge " + st}>
                          {STATE_LABEL[st]}
                        </span>
                        <div className="sp-actions">
                          <button
                            className="sp-btn small"
                            onClick={() => void scrollTo(h.id)}
                          >
                            定位
                          </button>
                          <button
                            className="sp-btn small"
                            onClick={() => {
                              setNoteFor(noteFor === h.id ? "" : h.id);
                              setNoteText("");
                            }}
                          >
                            批注
                          </button>
                          <button
                            className="sp-btn small danger"
                            title="删除高亮"
                            onClick={() => void removeHighlight(h.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <blockquote className={"sp-quote " + h.color}>
                        {h.exact}
                      </blockquote>
                      {needRebind && (
                        <button
                          className="sp-btn small gold"
                          onClick={() => void rebind(h)}
                        >
                          用当前选区重新绑定
                        </button>
                      )}
                      {h.annotations.map((a) => (
                        <div className="sp-ann" key={a.id}>
                          <span>{a.body}</span>
                          <button
                            className="sp-btn small danger"
                            title="删除批注"
                            onClick={() =>
                              void removeAnnotation(a.id, a.version)
                            }
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      ))}
                      {noteFor === h.id && (
                        <div className="sp-actions">
                          <input
                            className="sp-input"
                            placeholder="输入批注内容…"
                            value={noteText}
                            onChange={(e) => setNoteText(e.target.value)}
                          />
                          <button
                            className="sp-btn small gold"
                            onClick={() => void addAnnotation(h.id)}
                          >
                            保存批注
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {isHttp && !highlights.length && (
                  <p className="sp-muted">
                    当前网页暂无划线批注。授权后选中文本即可高亮。
                  </p>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <OfflineStatus library={library} />
            <input
              className="sp-input"
              type="search"
              placeholder="搜索书签…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="sp-filters">
              <select aria-label="合集" className="sp-input" value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">全部合集</option>
                <option value="none">未分类</option>
                {options(null)}
              </select>
              <select aria-label="标签" className="sp-input" value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">全部标签</option>
                {[...new Set(links.flatMap((b) => b.tags))].sort().map((t) => <option key={t}>{t}</option>)}
              </select>
              <select aria-label="排序" className="sp-input" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="default">默认顺序</option>
                <option value="latest">最新收藏</option>
                <option value="title">按标题</option>
              </select>
            </div>
            {filteredLinks.map((b) => (
              <a
                className="sp-row"
                key={b.id}
                href={b.url}
                target="_blank"
                rel="noreferrer"
              >
                <strong>{b.title}</strong>
                <small>{b.url}</small>
              </a>
            ))}
            {!filteredLinks.length && (
              <p className="sp-muted">{!auth ? "请先登录" : library.offline && !library.syncedAt && !links.length ? "暂无本地书签，请联网后重试" : library.refreshing && !library.syncedAt ? "正在加载…" : "没有匹配的书签"}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SidePanel />);
