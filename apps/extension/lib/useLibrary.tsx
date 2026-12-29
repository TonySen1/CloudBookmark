import { stored } from "./session";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { localState } from "./cache";
import { project, type Action, type Body, type QueuedOp } from "./queue";
import "./offline.css";

const empty = {
  ...project({ ops: [] }),
  acct: "",
  ops: [] as QueuedOp[],
  offline: false,
};

export async function request(acct: string, type: string, args: Body = {}) {
  const result = await chrome.runtime.sendMessage({
    type,
    accountKey: acct,
    ...args,
  });
  if (!result?.ok) throw Error(result?.error || "同步失败");
  return result;
}

export function useLibrary(
  acct: string,
  auto = true,
  resume?: React.RefObject<boolean>,
) {
  const [snapshot, set] = useState(empty);
  const [error, report] = useState("");
  const [refreshing, wait] = useState(false);
  const revision = useRef(0);
  const initial = useRef<Promise<unknown> | null>(null);
  const read = useCallback(async () => {
    const current = ++revision.current;
    if (!acct) return empty;
    const [state, { cacheStatus }] = await Promise.all([
      localState(acct),
      stored("cacheStatus"),
    ]);
    const data = {
      ...project(state),
      acct,
      ops: state.ops,
      offline: cacheStatus?.accountKey === acct && !!cacheStatus.offline,
    };
    if (current === revision.current) set(data);
    return data;
  }, [acct]);

  const refresh = useCallback(
    async (resume = false) => {
      wait(true);
      report("");
      try {
        const result = await request(acct, "cb:queue-flush", { resume });
        await read();
        return result;
      } catch (e: any) {
        report(e.message);
      } finally {
        wait(false);
      }
    },
    [acct, read],
  );

  useEffect(() => {
    set(empty);
    report("");
    if (!acct) return;
    const reload = () => void read().catch((e) => report(e.message));
    const changed = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area === "local" && changes.cacheStatus) reload();
    };
    chrome.storage.onChanged.addListener(changed);
    reload();
    if (auto) {
      initial.current = refresh(resume?.current);
      if (resume) resume.current = false;
    }
    return () => {
      revision.current++;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [acct, auto, read, refresh, resume]);

  // A context-menu editor needs duplicate detection even on the first launch.
  async function initialLibrary() {
    const data = await read();
    if (data.syncedAt || data.offline) return data;
    await initial.current;
    return read();
  }

  async function write(path: Action, body: Body) {
    const result = await request(acct, "cb:bookmark-write", { path, body });
    await read();
    return result.id as string | undefined;
  }

  return {
    ...(snapshot.acct === acct ? snapshot : empty),
    error,
    refreshing,
    refresh,
    write,
    read,
    initialLibrary,
  };
}

export function OfflineStatus({
  library,
}: {
  library: ReturnType<typeof useLibrary>;
}) {
  const { offline, syncedAt, refreshing, error } = library;
  if (!offline && !error) return null;
  return (
    <div className="cb-offline" aria-live="polite">
      <span>
        {error ||
          (syncedAt
            ? "离线 · 缓存于 " + new Date(syncedAt).toLocaleString()
            : "当前离线 · 尚未同步书签库")}
      </span>
      <button
        type="button"
        disabled={refreshing}
        onClick={() => void library.refresh()}
      >
        {refreshing ? "正在连接…" : "重试连接"}
      </button>
    </div>
  );
}
