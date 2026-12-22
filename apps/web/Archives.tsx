import React, { useState, useEffect } from "react";
import type { client } from "../../packages/domain/client";
import type { Link } from "../../packages/domain/html";
type Queue = {
  enabled: boolean;
  eligible: number;
  running: boolean;
  status?: { total: number; ready: number; failed: number; skipped: number };
};
export const archiveNames = {
  all: "全部",
  ready: "已归档",
  queued: "等待处理",
  failed: "归档失败",
};
export function failureText(error?: string | null) {
  if (!error) return "归档失败";
  if (error === "HTTP 403") return "网站拒绝访问 (403)";
  if (error === "HTTP 404") return "网页不存在 (404)";
  if (error === "HTTP 429") return "网站限流 (429)";
  if (error === "已阻止非公网地址") return "非公网地址";
  if (error === "不支持的地址或重定向") return "端口或跳转受限";
  if (error.includes("超时") || /ETIMEDOUT|timeout/i.test(error))
    return "连接超时";
  if (/ECONN|ENETUNREACH|socket|EHOSTUNREACH/.test(error))
    return "网络连接失败";
  if (/certificate|TLS/i.test(error)) return "证书或 TLS 校验失败";
  return error.length > 20 ? "归档失败" : error;
}
export type Stage = keyof typeof archiveNames;
// Avoid repeating failed third-party requests when switching layouts.
// Keep the cooldown in memory only and bound it for long-lived tabs.
const coverFailures = new Map<string, number>();
export function RemoteCover({ src }: { src?: string }) {
  const [failed, hide] = useState(
    () => !!src && (coverFailures.get(src) ?? 0) > Date.now(),
  );
  if (failed || !src || !src.startsWith("https://")) return null;
  return (
    <div className="cover-slot">
      <img
        className="cover"
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        src={src}
        onError={() => {
          if (coverFailures.size >= 256)
            coverFailures.delete(coverFailures.keys().next().value!);
          coverFailures.set(src, Date.now() + 60_000);
          hide(true);
        }}
      />
    </div>
  );
}
export function Archives({
  api,
  stage,
  choose,
  active,
  refresh,
  say,
}: {
  api: ReturnType<typeof client>;
  stage: Stage;
  choose: (s: Stage) => void;
  active: Link[];
  refresh: () => Promise<void>;
  say: (s: string) => void;
}) {
  const [queue, update] = useState<Queue>(),
    [pending, set] = useState(false);
  const queued = active.some((x) => x.archive === "queued");
  useEffect(() => {
    let canceled = false,
      timer: number;
    async function poll() {
      try {
        const state: Queue = await api("archive/status");
        if (canceled) return;
        update(state);
        if (state.running || queued)
          timer = window.setTimeout(() => {
            if (!canceled) {
              refresh().catch((e) => say(e.message));
              poll();
            }
          }, 4000);
        else await refresh();
      } catch (e: any) {
        if (!canceled) say(e.message);
      }
    }
    poll();
    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [pending, queued]);
  async function retry() {
    if (
      !confirm(
        "仅本次重试。系统解析为 Fake-IP 的网站及跳转域名会发送至 Google 加密 DNS，网站会收到页面请求。是否继续？",
      )
    )
      return;
    set(true);
    try {
      await api("archive/retry-fake-ip", {
        confirm: "single-batch-google-dns",
      });
      update(await api("archive/status"));
    } catch (e: any) {
      say(e.message);
    } finally {
      set(false);
    }
  }
  return (
    <div className="archive-panel">
      <div className="stages">
        {(Object.keys(archiveNames) as Stage[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === stage}
            className={k === stage ? "on" : ""}
            onClick={() => choose(k)}
          >
            {archiveNames[k]}{" "}
            {
              active.filter(
                (b) => b.archive && (k === "all" || k === b.archive),
              ).length
            }
          </button>
        ))}
      </div>
      {queue && (
        <div className="retry-panel">
          <div>
            {queue.status && (
              <p role="status">
                {queue.running ? "重试中" : "上次重试"} · 成功{" "}
                {queue.status.ready}　失败 {queue.status.failed}　跳过{" "}
                {queue.status.skipped}　共 {queue.status.total}
              </p>
            )}
            {!queue.running && (
              <p>
                {queue.enabled
                  ? queue.eligible +
                    " 条待检查，重试只处理代理模拟地址，内网地址会跳过。"
                  : "当前配置未启用批量重试"}
              </p>
            )}
          </div>
          <button
            disabled={
              pending || queue.running || !queue.enabled || !queue.eligible
            }
            onClick={retry}
          >
            批量重试
          </button>
        </div>
      )}
    </div>
  );
}
