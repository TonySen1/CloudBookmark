import React, { useEffect, useState } from "react";
import {
  User,
  Upload,
  Database,
  Lock,
  X,
  Download,
  RefreshCw,
  Palette,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import type { ThemePref } from "./theme";

type Tab = "account" | "appearance" | "import" | "backup" | "2fa";

type SettingsDialogProps = {
  api: (path: string, body?: unknown) => Promise<any>;
  version: string;
  theme: ThemePref;
  onThemeChange: (p: ThemePref) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenBackup: () => void;
};

export function SettingsDialog({
  api,
  version,
  theme,
  onThemeChange,
  onClose,
  onChanged,
  onOpenBackup,
}: SettingsDialogProps) {
  const [tab, setTab] = useState<Tab>("account");
  const [username, setUsername] = useState("");
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [curPw, setCurPw] = useState("");
  const [newUser, setNewUser] = useState("");
  const [newPw, setNewPw] = useState("");
  const [setupData, setSetupData] = useState<{
    secret: string;
    otpauthUrl: string;
  }>();
  const [totpCode, setTotpCode] = useState("");
  const [disablePw, setDisablePw] = useState("");
  const [backup, setBackup] = useState<any>();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadAccount() {
    const info = await api("account");
    setUsername(info.username || "");
    setNewUser(info.username || "");
    setTotpEnabled(!!info.totpEnabled);
  }

  async function loadBackup() {
    try {
      const info = await api("backups");
      setBackup(info);
    } catch {
      setBackup(undefined);
    }
  }

  useEffect(() => {
    void loadAccount().catch((e) => setMsg(e.message));
  }, []);

  useEffect(() => {
    setMsg("");
    if (tab === "backup") void loadBackup();
  }, [tab]);

  async function run(fn: () => Promise<void>) {
    setMsg("");
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      setMsg(e.message || "操作失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="tool wide settings-dialog"
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={onClose}
    >
      <div className="settings-shell">
        <div className="settings-nav">
          <div className="settings-user">
            <strong>{username || "管理员"}</strong>
            <small>设置</small>
          </div>
          {(
            [
              ["account", "账户", User],
              ["appearance", "外观", Palette],
              ["import", "导入与导出", Upload],
              ["backup", "备份", Database],
              ["2fa", "2FA", Lock],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? "on" : ""}
              onClick={() => setTab(id)}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
          <div className="settings-ver">CloudBookmark v{version}</div>
        </div>
        <div key={tab} className="settings-pane">
          <div className="settings-head">
            <h2>
              {
                {
                  account: "账户设置",
                  appearance: "外观与主题",
                  import: "导入与导出",
                  backup: "备份状态",
                  "2fa": "两步验证（2FA）",
                }[tab]
              }
            </h2>
            <button type="button" title="关闭" aria-label="关闭" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
          {msg && (
            <div className="notice" role="status">
              {msg}
            </div>
          )}
          {tab === "account" && (
            <form
              className="settings-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const res = await api("account", {
                    currentPassword: curPw,
                    username: newUser,
                    newPassword: newPw || undefined,
                  });
                  setUsername(res.username);
                  setCurPw("");
                  setNewPw("");
                  setMsg("账户信息已更新");
                });
              }}
            >
              <label>
                用户名
                <input
                  value={newUser}
                  onChange={(e) => setNewUser(e.target.value)}
                  required
                />
              </label>
              <label>
                当前密码
                <input
                  type="password"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  required
                  autoComplete="current-password"
                />
              </label>
              <label>
                新密码（留空则不修改，至少 10 位）
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  autoComplete="new-password"
                />
              </label>
              <button className="primary" disabled={busy}>
                保存账户设置
              </button>
            </form>
          )}
          {tab === "appearance" && (
            <div className="settings-stack">
              <p className="muted">选择网页版界面主题，偏好仅保存在当前浏览器。</p>
              <div className="theme-grid" role="group" aria-label="主题">
                {(
                  [
                    ["light", Sun, "浅色主题"],
                    ["dark", Moon, "深色主题"],
                    ["system", Monitor, "跟随系统"],
                  ] as const
                ).map(([value, Icon, label]) => (
                  <button
                    key={value}
                    type="button"
                    title={label}
                    aria-pressed={theme === value}
                    className={"theme-card" + (theme === value ? " on" : "")}
                    onClick={() => onThemeChange(value)}
                  >
                    <Icon size={20} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {tab === "import" && (
            <div className="settings-stack">
              <p className="muted">
                支持导入浏览器导出的 Netscape HTML 书签文件（追加模式）。
              </p>
              <label className="settings-file">
                <Upload size={16} />
                选择 HTML 文件导入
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
                      await onChanged();
                      setMsg(
                        `已导入 ${res.count} 条书签` +
                          (res.skipped ? `，跳过 ${res.skipped} 条无效网址` : ""),
                      );
                    });
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                type="button"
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
                <Download size={16} />
                导出活动书签（HTML）
              </button>
            </div>
          )}
          {tab === "backup" && (
            <div className="settings-stack">
              {backup ? (
                <>
                  <div className="settings-kv">
                    <span>当前修订 / 已备份</span>
                    <strong>
                      {backup.revision} / {backup.backed_up ?? "-"}
                    </strong>
                  </div>
                  <div className="settings-kv">
                    <span>最近备份时间</span>
                    <strong>
                      {backup.backup_time
                        ? new Date(backup.backup_time).toLocaleString("zh-CN")
                        : "暂无"}
                    </strong>
                  </div>
                  <div className="settings-kv">
                    <span>快照数量</span>
                    <strong>{backup.versions?.length || 0} 个</strong>
                  </div>
                  {backup.backup_error && (
                    <p className="danger">{backup.backup_error}</p>
                  )}
                </>
              ) : (
                <p className="muted">正在读取备份状态…</p>
              )}
              <div className="bar" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api("backups/run", {});
                      await loadBackup();
                      setMsg("本地快照已写入");
                    })
                  }
                >
                  <RefreshCw size={15} />
                  立即备份
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBackup();
                  }}
                >
                  打开历史恢复
                </button>
              </div>
            </div>
          )}
          {tab === "2fa" && (
            <div className="settings-stack">
              <div className="settings-kv">
                <span>当前状态</span>
                <strong>{totpEnabled ? "已启用" : "未启用"}</strong>
              </div>
              {!totpEnabled ? (
                <>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await api("2fa/setup", {});
                        setSetupData(res);
                        setTotpCode("");
                        setMsg("已生成密钥，请在验证器中添加并输入 6 位验证码确认");
                      })
                    }
                  >
                    生成 2FA 密钥
                  </button>
                  {setupData && (
                    <div className="settings-stack">
                      <label>
                        密钥（Base32，可手动填入验证器）
                        <input readOnly value={setupData.secret} />
                      </label>
                      <label>
                        otpauth URI
                        <input readOnly value={setupData.otpauthUrl} />
                      </label>
                      <label>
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
                        className="primary"
                        disabled={busy || totpCode.trim().length !== 6}
                        onClick={() =>
                          void run(async () => {
                            await api("2fa/enable", { code: totpCode.trim() });
                            setTotpEnabled(true);
                            setSetupData(undefined);
                            setTotpCode("");
                            setMsg("两步验证已启用");
                          })
                        }
                      >
                        验证并启用
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="settings-stack">
                  <label>
                    输入当前密码以停用 2FA
                    <input
                      type="password"
                      value={disablePw}
                      onChange={(e) => setDisablePw(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="danger"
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
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
