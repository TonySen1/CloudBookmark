import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Puzzle,
  User,
  Upload,
  Database,
  Lock,
  Download,
  RefreshCw,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import { NetworkError, type Tokens } from "../../../packages/domain/client";
import { accountKey, type QueuedOp } from "./queue";
import { extensionClient } from "./session";
import { useLibrary, request } from "./useLibrary";
import "./settings.css";

type Tab = "extension" | "account" | "import" | "backup" | "2fa";

const STATUS_LABEL: Record<QueuedOp["status"], string> = {
  pending: "待同步",
  paused_auth: "等待重新登录",
  conflict: "冲突",
};

export function SettingsView({
  mode = "tab",
  onBack,
}: {
  mode?: "tab" | "popup";
  onBack?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("extension");
  const [base, setBase] = useState("http://127.0.0.1:13789");
  const [auth, setAuth] = useState<Tokens | null>(null);
  const [username, setUsername] = useState("");
  const [origins, setOrigins] = useState<string[]>([]);
  const [address, setAddress] = useState(base);
  const [background, setBackground] = useState(true);
  const acct = auth && username ? accountKey(base, username) : "";
  const library = useLibrary(acct, false);
  const { ops, offline, syncedAt } = library;
  const [serverVer, setServerVer] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Account & 2FA state
  const [newUser, setNewUser] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [setupData, setSetupData] = useState<{
    secret: string;
    otpauthUrl: string;
  }>();
  const [totpCode, setTotpCode] = useState("");
  const [disablePw, setDisablePw] = useState("");

  // Backup state
  const [backup, setBackup] = useState<any>();

  const api = useMemo(() => extensionClient({base, auth, username}), [base, auth, username]);

  async function loadLocal() {
    const data = (await chrome.storage.local.get([
      "base",
      "auth",
      "username",
      "authorizedOrigins", "backgroundSync",
    ])) as {
      base?: string;
      auth?: Tokens | null;
      username?: string;
      authorizedOrigins?: string[]; backgroundSync?: boolean;
    };
    const nextBase = (data.base || "http://127.0.0.1:13789").replace(/\/$/, "");
    const nextUser = data.username || "";
    setBase(nextBase);
    setAddress(nextBase);
    setBackground(data.backgroundSync !== false);
    setAuth(data.auth || null);
    setUsername(nextUser);
    setNewUser(nextUser);
    setOrigins(data.authorizedOrigins || []);
  }

  useEffect(() => {
    void loadLocal();
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && (changes.auth || changes.base || changes.username)) void loadLocal();
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);

  useEffect(() => {
    setMsg("");
    if (!auth || offline) return;
    if (tab === "account" || tab === "2fa") {
      void api("account")
        .then((info) => {
          setUsername(info.username || username);
          setNewUser(info.username || username);
          setTotpEnabled(!!info.totpEnabled);
          if (info.version) setServerVer(String(info.version));
        })
        .catch(() => {});
    }
    if (tab === "backup") {
      void api("backups")
        .then((info) => setBackup(info))
        .catch((e) => setMsg(e.message || "读取备份状态失败"));
    }
  }, [tab, acct, offline]);

  async function run(fn: () => Promise<void>) {
    setMsg("");
    setBusy(true);
    try {
      if (tab !== "extension" && offline) throw Error("此操作需要联网，请先刷新缓存重试连接");
      await fn();
    } catch (e: any) {
      setMsg(e instanceof NetworkError ? "此操作需要联网，请稍后重试" : e?.message || "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function checkConnection() {
    setMsg("");
    try {
      const url = new URL(address.trim());
      if (
        !(
          url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(url.hostname))
        )
      ) {
        setMsg("请输入 HTTPS 服务地址或本机 HTTP 地址");
        return;
      }
      const hasPerm = await chrome.permissions
        .contains({ origins: [url.origin + "/*"] })
        .catch(() => false);
      if (!hasPerm) {
        const granted = await chrome.permissions.request({
          origins: [url.origin + "/*"],
        });
        if (!granted) {
          setMsg("需要授权访问书签服务器");
          return;
        }
      }
      const j = await extensionClient({ base: url.origin, username: "", auth: null })("status");
      if (base !== url.origin) {
        await navigator.locks.request("cb-session", () => chrome.storage.local.set({ base: url.origin, auth: null, username: "" }));
        setAuth(null);
        setUsername("");
      } else await chrome.storage.local.set({ base: url.origin });
      setBase(url.origin);
      if (j.version) setServerVer(j.version);
      setMsg(
        j.initialized
          ? `连接成功并已保存：${url.origin}（已初始化）`
          : `连接成功并已保存：${url.origin}（未初始化）`,
      );
    } catch (e: any) {
      setMsg("连接失败：" + (e?.message || "无法访问服务器"));
    }
  }

  async function revokeOrigin(origin: string) {
    await chrome.permissions
      .remove({ origins: [origin + "/*"] })
      .catch(() => {});
    const next = origins.filter((o) => o !== origin);
    await chrome.storage.local.set({ authorizedOrigins: next });
    setOrigins(next);
    setMsg(`已撤销 ${origin} 的划线授权`);
  }

  async function syncQueue() {
    const result = await library.refresh();
    if (!result) return;
    setMsg(result.offline ? "当前离线，已保留本地书签与待同步操作" :
      "缓存已刷新，已提交 " + result.sent + " 条操作" + (result.ops.length ? "，仍有 " + result.ops.length + " 条待处理" : ""));
  }

  const navItems: Array<[Tab, string, React.ComponentType<{ size?: number }>]> = [
    ["extension", "浏览器扩展", Puzzle],
    ["account", "账户", User],
    ["import", "导入", Upload],
    ["backup", "备份", Database],
    ["2fa", "2FA", Lock],
  ];

  return (
    <div className={"cb-settings" + (mode === "popup" ? " is-popup" : "")}>
      <div className="cb-s-nav">
        {onBack && (
          <button type="button" className="cb-s-back" onClick={onBack}>
            <ArrowLeft size={16} />
            返回书签库
          </button>
        )}
        <div className="cb-s-profile">
          <BrandMark size={26} />
          <div>
            <strong>CloudBookmark</strong>
            <small>{base.replace(/^https?:\/\//, "")}</small>
          </div>
        </div>
        <div className="cb-s-label">设置</div>
        {navItems.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={"cb-s-item" + (tab === id ? " on" : "")}
            onClick={() => setTab(id)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
        <div className="cb-s-ver">
          CloudBookmark v0.6.4{serverVer ? ` · 服务端 v${serverVer}` : ""}
        </div>
      </div>

      <div key={tab} className="cb-s-main">
        <h2>
          {
            {
              extension: "浏览器扩展",
              account: "账户",
              import: "导入与导出",
              backup: "备份",
              "2fa": "两步验证（2FA）",
            }[tab]
          }
        </h2>
        {msg && <div className="cb-s-msg" role="status">{msg}</div>}
        {library.error && <div className="cb-s-msg">{library.error}</div>}
        {offline && tab !== "extension" && <div className="cb-s-msg">当前离线，此页面的操作需要联网。</div>}

        {tab === "extension" && (
          <>
            <div className="cb-s-sec">
              <h3>服务器连接</h3>
              <div className="cb-s-row">
                <input
                  type="url"
                  aria-label="服务器地址"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
                <button
                  type="button"
                  className="cb-s-btn gold"
                  onClick={() => void checkConnection()}
                >
                  检测连接
                </button>
              </div>
              <p className="cb-s-muted">
                当前账号：{username || "未登录"} · 扩展版本：0.6.4
              </p>
            </div>

            <div className="cb-s-sec">
              <h3>本地书签缓存</h3>
              <p className="cb-s-muted">
                {offline ? "离线 · " : ""}已缓存 {library.links.length} 条书签 · 上次同步 {syncedAt ? new Date(syncedAt).toLocaleString() : "尚未同步"}
              </p>
              <label className="cb-s-check">
                <input type="checkbox" checked={background} onChange={(e) => {
                  setBackground(e.target.checked);
                  void chrome.storage.local.set({ backgroundSync: e.target.checked });
                }} />
                启动时及每 15 分钟后台同步
              </label>
              <div className="cb-s-row">
                <button type="button" className="cb-s-btn" disabled={!acct || busy || library.refreshing}
                  onClick={() => void run(syncQueue)}>{library.refreshing ? "正在刷新…" : "立即刷新缓存"}</button>
                <button type="button" className="cb-s-btn danger" disabled={!acct || busy || library.refreshing}
                  onClick={() => void run(async () => {
                    await request(acct, "cb:cache-clear");
                    await library.read();
                    setMsg("本地缓存已清空，未提交的操作仍保留在队列中");
                  })}>清空本地缓存</button>
              </div>
            </div>
            <div className="cb-s-sec">
              <h3>网页划线权限</h3>
              <p className="cb-s-muted">
                已授权网页划线站点（{origins.length}）
              </p>
              {origins.length ? (
                origins.map((origin) => (
                  <div className="cb-s-kv" key={origin}>
                    <span>{origin}</span>
                    <button
                      type="button"
                      className="cb-s-btn danger"
                      onClick={() => void revokeOrigin(origin)}
                    >
                      撤销授权
                    </button>
                  </div>
                ))
              ) : (
                <p className="cb-s-muted">
                  尚未授权任何站点。在侧栏点击「授权在此站点启用划线」可按站点开启。
                </p>
              )}
            </div>

            <div className="cb-s-sec">
              <div
                className="cb-s-row"
                style={{ justifyContent: "space-between" }}
              >
                <h3>离线同步队列（{ops.length}）</h3>
                <button
                  type="button"
                  className="cb-s-btn"
                  disabled={!acct || busy || library.refreshing} onClick={() => void run(syncQueue)}
                >
                  立即同步
                </button>
              </div>
              {ops.length ? (
                ops.map((op) => (
                  <div className="cb-s-kv" key={op.key}>
                    <div>
                      <div className="cb-s-row">
                        <span className={"cb-s-badge " + op.status}>
                          {STATUS_LABEL[op.status]}
                        </span>
                        <strong>
                          {String(op.body.title || op.body.url || op.path)}
                        </strong>
                      </div>
                      <p className="cb-s-muted">
                        {op.path} · 重试 {op.attempts} 次
                        {op.error ? ` · ${op.error}` : ""}
                      </p>
                    </div>
                    <div className="cb-s-row">
                      {op.status === "conflict" && (
                        <button
                          type="button"
                          className="cb-s-btn"
                          title="按上次同步的书签版本重新提交此操作"
                          disabled={busy || library.refreshing}
                          onClick={() =>
                            void run(async () => { await request(acct, "cb:queue-retry", {key: op.key}); await syncQueue(); })
                          }
                        >
                          重试
                        </button>
                      )}
                      <button
                        type="button"
                        className="cb-s-btn danger"
                        disabled={busy || library.refreshing}
                        onClick={() =>
                          void run(async () => { await request(acct, "cb:queue-remove", {key: op.key}); await library.read(); })
                        }
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="cb-s-muted">当前账号没有待同步的离线操作。</p>
              )}
            </div>

            <div className="cb-s-sec">
              <h3>快捷键与地址栏</h3>
              <p className="cb-s-muted">
                <span className="cb-s-kbd">Alt+Shift+B</span> 打开弹窗 ·{" "}
                <span className="cb-s-kbd">Alt+Shift+S</span> 收藏当前页 ·{" "}
                <span className="cb-s-kbd">Alt+Shift+P</span> 打开侧栏 ·
                地址栏输入 <span className="cb-s-kbd">cb</span> + 空格搜索书签。
              </p>
            </div>
          </>
        )}

        {tab === "account" && (
          <div className="cb-s-sec">
            {!auth ? (
              <p className="cb-s-muted">请先在扩展弹窗登录 CloudBookmark。</p>
            ) : (
              <form
                style={{ display: "grid", gap: 10 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const res = await api("account", {
                      currentPassword: curPw,
                      username: newUser,
                      newPassword: newPw || undefined,
                    });
                    setUsername(res.username);
                    await chrome.storage.local.set({ username: res.username });
                    setCurPw("");
                    setNewPw("");
                    setMsg("账户信息已更新");
                  });
                }}
              >
                <label className="cb-s-field">
                  用户名
                  <input
                    value={newUser}
                    onChange={(e) => setNewUser(e.target.value)}
                    required
                  />
                </label>
                <label className="cb-s-field">
                  当前密码
                  <input
                    type="password"
                    value={curPw}
                    onChange={(e) => setCurPw(e.target.value)}
                    required
                  />
                </label>
                <label className="cb-s-field">
                  新密码（留空则不修改，至少 10 位）
                  <input
                    type="password"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                  />
                </label>
                <button type="submit" className="cb-s-btn gold" disabled={busy}>
                  保存账户设置
                </button>
              </form>
            )}
          </div>
        )}

        {tab === "import" && (
          <div className="cb-s-sec">
            {!auth ? (
              <p className="cb-s-muted">请先在扩展弹窗登录 CloudBookmark。</p>
            ) : (
              <>
                <p className="cb-s-muted">
                  支持导入 Netscape HTML 书签文件（追加模式）或导出当前活动书签。
                </p>
                <div className="cb-s-row">
                  <label className="cb-s-btn gold">
                    <Upload size={15} />
                    选择 HTML 导入
                    <input
                      type="file"
                      accept=".html,.htm"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void run(async () => {
                          const html = await file.text();
                          const res = await api("import", { html });
                          setMsg(
                            `已导入 ${res.count} 条书签` +
                              (res.skipped
                                ? `，跳过 ${res.skipped} 条无效网址`
                                : ""),
                          );
                        });
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="cb-s-btn"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const blob = await api("export");
                        const a = document.createElement("a");
                        a.href = URL.createObjectURL(blob);
                        a.download = "CloudBookmark.html";
                        a.click();
                        URL.revokeObjectURL(a.href);
                        setMsg("已导出 HTML 书签文件");
                      })
                    }
                  >
                    <Download size={15} />
                    导出 HTML
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {tab === "backup" && (
          <div className="cb-s-sec">
            {!auth ? (
              <p className="cb-s-muted">请先在扩展弹窗登录 CloudBookmark。</p>
            ) : (
              <>
                {backup ? (
                  <>
                    <div className="cb-s-kv">
                      <span>当前修订 / 已备份</span>
                      <strong>
                        {backup.revision} / {backup.backed_up ?? "-"}
                      </strong>
                    </div>
                    <div className="cb-s-kv">
                      <span>最近备份时间</span>
                      <strong>
                        {backup.backup_time
                          ? new Date(backup.backup_time).toLocaleString("zh-CN")
                          : "暂无"}
                      </strong>
                    </div>
                    <div className="cb-s-kv">
                      <span>快照数量</span>
                      <strong>{backup.versions?.length || 0} 个</strong>
                    </div>
                    {backup.backup_error && (
                      <p className="cb-s-muted" style={{ color: "#f29b9b" }}>
                        {backup.backup_error}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="cb-s-muted">正在读取备份状态…</p>
                )}
                <div className="cb-s-row">
                  <button
                    type="button"
                    className="cb-s-btn gold"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api("backups/run", {});
                        setBackup(await api("backups"));
                        setMsg("本地快照已写入");
                      })
                    }
                  >
                    <RefreshCw size={15} />
                    立即备份
                  </button>
                  <a
                    className="cb-s-btn"
                    href={base.replace(/\/$/, "") + "/"}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: "none" }}
                  >
                    在网页端管理恢复
                  </a>
                </div>
              </>
            )}
          </div>
        )}

        {tab === "2fa" && (
          <div className="cb-s-sec">
            {!auth ? (
              <p className="cb-s-muted">请先在扩展弹窗登录 CloudBookmark。</p>
            ) : (
              <>
                <div className="cb-s-kv">
                  <span>当前状态</span>
                  <strong>{totpEnabled ? "已启用" : "未启用"}</strong>
                </div>
                {!totpEnabled ? (
                  <>
                    <button
                      type="button"
                      className="cb-s-btn gold"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const res = await api("2fa/setup", {});
                          setSetupData(res);
                          setTotpCode("");
                          setMsg(
                            "已生成密钥，请添加到验证器并输入 6 位验证码确认",
                          );
                        })
                      }
                    >
                      生成 2FA 密钥
                    </button>
                    {setupData && (
                      <>
                        <label className="cb-s-field">
                          密钥（Base32）
                          <input readOnly value={setupData.secret} />
                        </label>
                        <label className="cb-s-field">
                          otpauth URI
                          <input readOnly value={setupData.otpauthUrl} />
                        </label>
                        <label className="cb-s-field">
                          6 位验证码
                          <input
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="000000"
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="cb-s-btn gold"
                          disabled={busy || totpCode.trim().length !== 6}
                          onClick={() =>
                            void run(async () => {
                              await api("2fa/enable", {
                                code: totpCode.trim(),
                              });
                              setTotpEnabled(true);
                              setSetupData(undefined);
                              setTotpCode("");
                              setMsg("两步验证已启用");
                            })
                          }
                        >
                          验证并启用
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <label className="cb-s-field">
                      输入当前密码以停用 2FA
                      <input
                        type="password"
                        value={disablePw}
                        onChange={(e) => setDisablePw(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="cb-s-btn danger"
                      disabled={busy || !disablePw}
                      onClick={() =>
                        void run(async () => {
                          await api("2fa/disable", { password: disablePw });
                          setTotpEnabled(false);
                          setDisablePw("");
                          setMsg("两步验证已停用");
                        })
                      }
                    >
                      停用两步验证
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
