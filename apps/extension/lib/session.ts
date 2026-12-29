import { client, type Tokens } from "../../../packages/domain/client";
import { localState } from "./cache";
import { accountKey, pauseForLogin } from "./queue";

export type Session = { base: string; username: string; auth: Tokens | null };

export type ExtensionStorage = Partial<Session> & {
  cacheStatus?: { accountKey: string; offline: boolean };
  libraryCache?: {
    accountKey: string;
    links: { title: string; url: string; tags: string[] }[];
  };
};

export async function stored(...keys: (keyof ExtensionStorage)[]) {
  return (await chrome.storage.local.get(keys)) as ExtensionStorage;
}

export async function session(): Promise<Session> {
  const data = await stored("base", "auth", "username");
  return {
    base: (data.base || "http://127.0.0.1:13789").replace(/\/$/, ""),
    username: data.username || "",
    auth: data.auth || null,
  };
}

export function keyOf(s: Session) {
  return accountKey(s.base, s.username);
}

// Refresh tokens rotate. Share a single renewal across extension contexts.
export function extensionClient(s: Session) {
  return client(
    s.base,
    s.auth,
    async (auth) => {
      if (auth) return chrome.storage.local.set({ auth });
      // Pause before publishing sign-out, even if another view encountered
      // the revoked refresh token before the queue worker did.
      try {
        await localState(keyOf(s), ({ ops }) => pauseForLogin(ops), "skip");
      } finally {
        await chrome.storage.local.set({ auth: null });
      }
    },
    (current, refresh) =>
      navigator.locks.request("cb-session", async () => {
        const active = await session();
        if (!active.auth || keyOf(active) !== keyOf(s))
          throw Error("登录状态已变更");
        return active.auth.refresh === current.refresh
          ? refresh()
          : active.auth;
      }),
  );
}
