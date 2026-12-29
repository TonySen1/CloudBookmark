import { NetworkError } from "../../../packages/domain/client";
import { localState } from "./cache";
import {
  acknowledge,
  enqueue,
  failOp,
  prepare,
  project,
  retryConflict,
  type Action,
  type Body,
  type LocalState,
} from "./queue";
import { extensionClient, keyOf, session, stored } from "./session";

const alarm = "cb-queue-flush";
export const periodic = "cb-library-sync";
export async function configureSync() {
  const { backgroundSync } = await chrome.storage.local.get("backgroundSync");
  if (backgroundSync === false) await chrome.alarms.clear(periodic);
  else await chrome.alarms.create(periodic, { periodInMinutes: 15 });
  return backgroundSync !== false;
}

type Replacement = { local: string; id: string };
async function publish(
  acct: string,
  state: LocalState,
  offline?: boolean,
  replacement?: Replacement,
) {
  const { cacheStatus } = await stored("cacheStatus");
  const library = project(state);
  const links = library.links
    .filter((l) => !l.trashed)
    .map(({ title, url, tags }) => ({ title, url, tags }));
  await chrome.storage.local.set({
    libraryCache: { accountKey: acct, links },
    cacheStatus: {
      accountKey: acct,
      revision: crypto.randomUUID(),
      replacement: replacement && {
        ...replacement,
        version: library.links.find((b) => b.id === replacement.id)?.version,
      },
      offline:
        offline ?? (cacheStatus?.accountKey === acct && cacheStatus.offline),
    },
  });
}

// Never hold the session lock across library or mutation requests. Local writes
// remain available during timeouts. Discard stale replies after clear or logout.
let generation = 0;
async function update(
  acct: string,
  change: (state: LocalState) => void,
  offline?: boolean,
  epoch = generation,
  persist = false,
  replacement?: Replacement,
) {
  return navigator.locks.request("cb-session", async () => {
    const active = await session();
    if (generation !== epoch || keyOf(active) !== acct || !active.auth)
      throw Error("登录或缓存状态已变更");
    const state = await localState(acct, change, persist ? "write" : "read");
    await publish(acct, state, offline, replacement);
    return state;
  });
}

export async function clearCache(acct: string) {
  await navigator.locks.request("cb-session", async () => {
    const active = await session();
    if (keyOf(active) === acct) generation++;
    await localState(
      acct,
      (state) => {
        delete state.library;
      },
      "write",
    );
    const { libraryCache, cacheStatus } = await stored(
      "libraryCache",
      "cacheStatus",
    );
    if (!libraryCache?.accountKey || libraryCache.accountKey === acct) {
      await chrome.storage.local.remove("libraryCache");
      if (
        keyOf(active) === acct &&
        active.auth &&
        cacheStatus?.accountKey === acct
      )
        await chrome.storage.local.set({
          cacheStatus: { ...cacheStatus, revision: crypto.randomUUID() },
        });
      else await chrome.storage.local.remove("cacheStatus");
    }
  });
}

export async function writeBookmark(acct: string, path: Action, body: Body) {
  if (!["bookmarks", "star", "restore", "trash"].includes(path))
    throw Error("此操作需要联网");
  let id;
  await update(acct, (state) => {
    id = enqueue(state, acct, path, body);
  });
  await chrome.alarms.create(alarm, { delayInMinutes: 1 });
  const { cacheStatus } = await stored("cacheStatus");
  if (!cacheStatus?.offline)
    void sync(acct, { onlyPending: true }).catch(() => {});
  return id;
}

export async function manageQueue(acct: string, key: string, retry: boolean) {
  await update(acct, (state) => {
    const op = state.ops.find((o) => o.key === key);
    if (!op) return;
    if (!retry) state.ops.splice(state.ops.indexOf(op), 1);
    else {
      if (op.status === "paused_auth") throw Error("请重新登录后再同步");
      retryConflict(state, key);
    }
  });
}

export function sync(
  acct: string,
  { resume = false, onlyPending = false } = {},
) {
  const epoch = generation;
  return navigator.locks.request("cb-sync:" + acct, async () => {
    const active = await session();
    if (!active.auth || keyOf(active) !== acct || epoch !== generation)
      throw Error("请先登录");
    // A previous flush can drain writes that arrived while it was running.
    if (
      onlyPending &&
      !(await localState(acct, undefined, "skip")).ops.some(
        (o) => o.status === "pending",
      )
    )
      return;
    const api = extensionClient(active);
    let sent = 0;
    if (resume)
      await localState(
        acct,
        ({ ops }) => {
          for (const op of ops)
            if (op.status === "paused_auth") {
              op.status = "pending";
              delete op.error;
            }
        },
        "skip",
      );
    try {
      while (epoch === generation) {
        const { ops } = await localState(
          acct,
          (state) => {
            const op = state.ops.find((o) => o.status === "pending");
            if (op) prepare(op);
          },
          "skip",
        );
        const op = ops.find((o) => o.status === "pending");
        if (!op) break;
        let result;
        try {
          result = await api(op.path, prepare(op), op.key);
        } catch (error: any) {
          let status;
          await localState(
            acct,
            ({ ops }) => {
              status = failOp(ops, op.key, error);
            },
            "skip",
          );
          if (status === "conflict") continue;
          if (status === "pending")
            await chrome.alarms.create(alarm, { delayInMinutes: 1 });
          throw error;
        }
        const replacement = op.submitted
          ? { local: "local:" + op.key, id: result.id }
          : undefined;
        await update(
          acct,
          (state) => acknowledge(state, op.key, result.id),
          false,
          epoch,
          true,
          replacement,
        );
        sent++;
      }
      if (epoch !== generation) throw Error("缓存已清空");
      const data = await api("library");
      if (!Array.isArray(data?.links) || !Array.isArray(data?.folders))
        throw new NetworkError();
      const state = await update(
        acct,
        (state) => {
          state.library = {
            folders: data.folders,
            links: data.links,
            syncedAt: Date.now(),
          };
        },
        false,
        epoch,
        true,
      );
      return { sent, ops: state.ops, offline: false };
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error;
      const state = await update(acct, () => {}, true, epoch);
      return { sent, ops: state.ops, offline: true };
    }
  });
}
