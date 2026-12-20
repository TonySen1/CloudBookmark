import React, { useEffect, useState } from "react";
import { GitMerge, HeartPulse, LoaderCircle, Trash2 } from "lucide-react";
import type { Link, Folder } from "../../packages/domain/html";
import { canonicalUrl } from "../../packages/domain/url";
import type { client } from "../../packages/domain/client";
export type LinkCheck = {
  bookmark: string;
  url: string;
  state: string;
  kind: string;
  status: number | null;
  error: string | null;
  streak: number;
  checked_at: string;
  suggested: boolean;
  title: string;
  version: number;
  collection: string | null;
};
export type CheckStatus = {
  total: number;
  done: number;
  ok: number;
  broken: number;
  limited: number;
  blocked: number;
};
export type Checks = {
  running: boolean;
  status?: CheckStatus;
  items: LinkCheck[];
};
export const checkNames: Record<string, string> = {
  ok: "可访问",
  notfound: "网页不存在 404",
  gone: "已移除 410",
  server: "服务器错误",
  timeout: "连接超时",
  network: "网络连接失败",
  auth: "访问受限 401/403",
  ratelimit: "网站限流 429",
  other: "其他状态",
  blocked: "已跳过（内网或受限地址）",
};
type Api = ReturnType<typeof client>;
type Repo = {
  api: Api;
  busy: boolean;
  refresh: () => Promise<void>;
  say: (s: string) => void;
};
export function Duplicates({
  active,
  folders,
  path,
  ...repo
}: Repo & {
  active: Link[];
  folders: Folder[];
  path: (f: Folder) => string;
}) {
  const map = new Map<string, Link[]>();
  for (const b of active) {
    const key = canonicalUrl(b.url);
    if (!key) continue;
    const list = map.get(key) || [];
    list.push(b);
    map.set(key, list);
  }
  const groups: { key: string; items: Link[] }[] = [];
  for (const [key, items] of map)
    if (items.length > 1)
      groups.push({
        key,
        items: [...items].sort((a, b) =>
          a.created < b.created
            ? -1
            : a.created > b.created
              ? 1
              : a.id < b.id
                ? -1
                : 1,
        ),
      });
  groups.sort(
    (a, b) => b.items.length - a.items.length || (a.key < b.key ? -1 : 1),
  );
  if (!groups.length)
    return (
      <div className="maintain-panel dup-panel">
        <div className="bar">
          <h2>
            <GitMerge /> 重复书签
          </h2>
          <small>没有发现重复</small>
        </div>
        <p>
          按规范地址分组：忽略 http/https、www. 前缀、锚点、末尾斜杠、参数顺序和
          utm_ 等跟踪参数；标题或合集不同仍算重复。
        </p>
      </div>
    );
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="maintain-panel dup-panel">
      <div className="bar">
        <h2>
          <GitMerge /> 重复书签
        </h2>
        <small>
          {groups.length} 组 · 共 {total} 条
        </small>
      </div>
      <p>
        每组选一条保留，其余移入回收站；标签与笔记会合并到保留项，网址、标题和合集以保留项为准。
      </p>
      {groups.map((group) => (
        <DupGroup
          key={group.key}
          group={group}
          folders={folders}
          path={path}
          {...repo}
        />
      ))}
    </div>
  );
}
function DupGroup({
  group,
  folders,
  path,
  api,
  busy,
  refresh,
  say,
}: Repo & {
  group: { key: string; items: Link[] };
  folders: Folder[];
  path: (f: Folder) => string;
}) {
  const [chosen, setChosen] = useState(group.items[0].id);
  const [working, set] = useState(false);
  const primary = group.items.find((x) => x.id === chosen) || group.items[0];
  const sources = group.items.filter((x) => x.id !== primary.id);
  async function merge() {
    if (
      !confirm(
        "将把其余 " +
          sources.length +
          " 条重复书签移入回收站，并把它们的标签与笔记合并到「" +
          primary.title +
          "」。继续？",
      )
    )
      return;
    set(true);
    try {
      const r = await api("merge-duplicates", {
        id: primary.id,
        version: primary.version,
        sources: sources.map(({ id, version }) => ({ id, version })),
      });
      await refresh();
      say("已合并 " + r.count + " 条重复书签");
    } catch (e: any) {
      say(e.message);
    } finally {
      set(false);
    }
  }
  return (
    <section className="dup-group">
      <h3>{group.key}</h3>
      {group.items.map((b) => {
        const folder = folders.find((f) => f.id === b.collection);
        return (
          <label key={b.id} className="dup-item">
            <input
              type="radio"
              name={"keep-" + group.key}
              checked={primary.id === b.id}
              onChange={() => setChosen(b.id)}
            />
            <div>
              <strong>{b.title}</strong>
              <small>{b.url}</small>
              <div className="meta">
                {folder && <span className="truncate">{path(folder)}</span>}
                <span>{b.favorite ? "已星标" : "未星标"}</span>
                <span>{b.tags.length ? "标签 " + b.tags.join("、") : "无标签"}</span>
                <span>
                  {b.archive === "ready"
                    ? "已归档"
                    : b.archive === "failed"
                      ? "归档失败"
                      : "等待归档"}
                </span>
                <span>{b.note ? "有笔记" : "无笔记"}</span>
                <time>{new Date(b.created).toLocaleDateString()}</time>
              </div>
              {b.note && <p className="line-clamp-2">{b.note}</p>}
            </div>
          </label>
        );
      })}
      <button className="primary" disabled={busy || working} onClick={merge}>
        合并 {sources.length} 条到所选
      </button>
    </section>
  );
}
export function LinkChecks({
  checks,
  api,
  busy,
  refresh,
  refreshChecks,
  say,
}: {
  checks: Checks;
  api: Api;
  busy: boolean;
  refresh: () => Promise<void>;
  refreshChecks: () => Promise<void>;
  say: (s: string) => void;
}) {
  const [working, set] = useState(false);
  const st = checks.status;
  const shown = checks.items;
  useEffect(() => {
    if (!checks.running) return;
    const timer = setInterval(() => {
      refreshChecks().catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [checks.running]);
  async function start(ids?: string[]) {
    if (
      !confirm(
        "将逐条访问书签网址检查可用性：每条发出一次 HEAD 请求，超时 10 秒。内网、保留地址、非标准端口和含令牌的链接会跳过。是否继续？",
      )
    )
      return;
    set(true);
    try {
      await api("check-links", ids ? { ids } : {});
      await refreshChecks();
    } catch (e: any) {
      say(e.message);
    } finally {
      set(false);
    }
  }
  return (
    <div className="maintain-panel checks-panel">
      <div className="bar">
        <h2>
          <HeartPulse /> 死链检查
        </h2>
        <small>{shown.length ? "已检查 " + shown.length + " 条" : "尚未检查"}</small>
        <button
          className="primary"
          disabled={busy || working || checks.running}
          onClick={() => start()}
        >
          {checks.running ? (
            <LoaderCircle className="spin" />
          ) : (
            <HeartPulse />
          )}
          {checks.running ? "检查中…" : "检查全部书签"}
        </button>
      </div>
      {st && (
        <p role="status">
          进度 {st.done} / {st.total} · 可访问 {st.ok} · 失效 {st.broken} · 受限{" "}
          {st.limited} · 跳过 {st.blocked}
        </p>
      )}
      <p>
        每条只发一次 HEAD 请求，遵循与归档相同的限制：仅 HTTP(S)、公网地址、标准端口；内网、受限地址与非标准端口跳过。连续两次失效才标记「建议处理」，401/403/429
        只记为受限，不会建议删除。结果仅供参考，不会自动删除书签，也不随备份保存。
      </p>
      {shown.length > 0 && (
        <ul className="check-list">
          {shown.map((x) => (
            <li key={x.bookmark} className={"check-item " + x.state}>
              <div>
                <strong className="truncate">{x.title}</strong>
                <small className="truncate">{x.url}</small>
                <p className="meta">
                  <span className={"check-kind " + x.kind}>
                    {x.suggested ? "建议处理 · " : ""}
                    {checkNames[x.kind] || x.kind}
                    {x.status ? " · HTTP " + x.status : ""}
                    {x.error ? " · " + x.error : ""}
                  </span>
                  <span>连续失效 {x.streak} 次</span>
                  <time>{new Date(x.checked_at).toLocaleString()}</time>
                </p>
              </div>
              <div className="actions">
                {x.suggested && (
                  <button
                    title="移入回收站"
                    disabled={busy}
                    onClick={async () => {
                      if (!confirm("将把「" + x.title + "」移入回收站？")) return;
                      try {
                        await api("trash", {
                          id: x.bookmark,
                          version: x.version,
                        });
                        await refresh();
                        await refreshChecks();
                        say("已移入回收站");
                      } catch (e: any) {
                        say(e.message);
                      }
                    }}
                  >
                    <Trash2 />
                  </button>
                )}
                <button
                  title="重新检查"
                  disabled={busy || working || checks.running}
                  onClick={() => start([x.bookmark])}
                >
                  重查
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
