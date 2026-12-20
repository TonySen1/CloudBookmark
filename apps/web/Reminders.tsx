import React, { useEffect, useState } from "react";
import { Bell, BellRing, Check } from "lucide-react";
import type { Link } from "../../packages/domain/html";
import type { client } from "../../packages/domain/client";
type Api = ReturnType<typeof client>;
type Repo = {
  api: Api;
  busy: boolean;
  refresh: () => Promise<void>;
  say: (s: string) => void;
};
export function whenText(at: number, now: number) {
  const diff = at - now;
  if (diff <= 0) return "已到期";
  const minutes = Math.ceil(diff / 60000);
  if (minutes < 60) return "还有 " + minutes + " 分钟";
  const hours = Math.round(diff / 3600000);
  if (hours < 24) return "还有 " + Math.max(1, hours) + " 小时";
  return "还有 " + Math.max(1, Math.round(diff / 86400000)) + " 天";
}
export function Reminders({
  links,
  now,
  api,
  busy,
  refresh,
  say,
}: Repo & { links: Link[]; now: number }) {
  const [perm, setPerm] = useState<string>(() =>
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  const [working, setWorking] = useState("");
  useEffect(() => {
    setPerm(
      typeof Notification === "undefined"
        ? "unsupported"
        : Notification.permission,
    );
  }, [now]);
  const items = links
    .filter((b) => b.remind_at)
    .sort((a, b) => Date.parse(a.remind_at!) - Date.parse(b.remind_at!));
  const due = items.filter((b) => Date.parse(b.remind_at!) <= now).length;
  async function ask() {
    if (typeof Notification === "undefined") return;
    try {
      const result = await Notification.requestPermission();
      setPerm(result);
      say(
        result === "granted"
          ? "浏览器通知已开启"
          : result === "denied"
            ? "浏览器通知已被拒绝，可在站点设置中重新允许"
            : "尚未允许浏览器通知",
      );
    } catch {
      say("浏览器通知申请失败");
    }
  }
  async function setAt(b: Link, at: Date | null) {
    setWorking(b.id);
    try {
      await api("remind", {
        id: b.id,
        version: b.version,
        at: at ? at.toISOString() : null,
      });
      await refresh();
      say(at ? "已延后到 " + at.toLocaleString() : "已完成提醒");
    } catch (e: any) {
      say(e.message);
    } finally {
      setWorking("");
    }
  }
  return (
    <div className="maintain-panel remind-panel">
      <div className="bar">
        <h2>
          <BellRing /> 到期提醒
        </h2>
        <small>
          {items.length
            ? "共 " + items.length + " 条" + (due ? " · 已到期 " + due + " 条" : "")
            : "没有待处理的提醒"}
        </small>
      </div>
      <div className="notify-bar">
        {perm === "granted" ? (
          <small className="notify-state on">
            <Bell /> 浏览器通知已开启
          </small>
        ) : perm === "denied" ? (
          <small className="notify-state">
            浏览器通知已被拒绝，可在站点设置中重新允许
          </small>
        ) : perm === "unsupported" ? (
          <small className="notify-state">
            当前浏览器不支持系统通知，仅显示站内提醒
          </small>
        ) : (
          <>
            <button className="primary" disabled={busy} onClick={ask}>
              <Bell /> 开启浏览器通知
            </button>
            <small>浏览器会在你点击后询问是否允许通知</small>
          </>
        )}
      </div>
      <p>
        提醒保存在书签库，随备份、恢复和 HTML 导出保留。到期时在页面顶部提示；允许浏览器通知后，每个到期提醒在此浏览器发送一次系统通知。提醒不会自动删除或修改书签。
      </p>
      {items.length > 0 ? (
        <ul className="remind-list">
          {items.map((b) => {
            const at = Date.parse(b.remind_at!),
              overdue = at <= now;
            return (
              <li
                key={b.id}
                className={"remind-item" + (overdue ? " due" : "")}
              >
                <div>
                  <a
                    className="truncate"
                    href={b.url}
                    target="_blank"
                    rel="noreferrer"
                    title={b.url}
                  >
                    {b.title}
                  </a>
                  <small className="truncate">{b.url}</small>
                  <p className="meta">
                    <span
                      className={"remind-state" + (overdue ? " due" : "")}
                    >
                      {whenText(at, now)}
                    </span>
                    <span>{new Date(at).toLocaleString()}</span>
                  </p>
                </div>
                <div className="actions">
                  <button
                    disabled={busy || working === b.id}
                    title="延后 1 天"
                    onClick={() =>
                      setAt(b, new Date(Date.now() + 24 * 3600 * 1000))
                    }
                  >
                    延后 1 天
                  </button>
                  <button
                    disabled={busy || working === b.id}
                    title="完成提醒"
                    onClick={() => setAt(b, null)}
                  >
                    <Check /> 完成
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>
          在书签的「编辑书签」对话框里填写「提醒时间」即可创建提醒；完成后提醒会从书签上清除，书签本身保留。
        </p>
      )}
    </div>
  );
}
