import { defineBackground } from "wxt/utils/define-background";
import { client, type Tokens } from "../../../packages/domain/client";
import {
  accountKey,
  enqueueOp,
  flushQueue,
  listOps,
} from "../lib/queue";

type AuthState = {
  base: string;
  auth: Tokens | null;
  username: string;
};

type CachedLink = {
  title: string;
  url: string;
  tags: string[];
  trashed?: string | null;
};

function escapeXml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isHttpUrl(url?: string): url is string {
  return !!url && /^https?:\/\//i.test(url);
}

async function getAuthState(): Promise<AuthState> {
  const data = (await chrome.storage.local.get([
    "base",
    "auth",
    "username",
  ])) as Partial<AuthState>;
  return {
    base: (data.base || "http://127.0.0.1:13789").replace(/\/$/, ""),
    auth: data.auth || null,
    username: data.username || "",
  };
}

function makeApi(state: AuthState) {
  return client(state.base, state.auth, (t) => {
    void chrome.storage.local.set({ auth: t });
  });
}

async function openSidePanelForTab(tab?: chrome.tabs.Tab) {
  try {
    if (chrome.sidePanel?.open && tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      return;
    }
  } catch {
    // Fallback to popup window if sidePanel is unavailable or denied.
  }
  await chrome.windows.create({
    url: chrome.runtime.getURL("sidepanel.html"),
    type: "popup",
    width: 420,
    height: 700,
  });
}

async function runFlush() {
  const state = await getAuthState();
  if (!state.auth || !state.username) {
    return { sent: 0, ops: await listOps(accountKey(state.base, state.username)) };
  }
  return flushQueue(state.base, state.auth, state.username, (t) => {
    void chrome.storage.local.set({ auth: t });
  });
}

export default defineBackground(() => {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
      for (const [id, title, context] of [
        ["page", "收藏此网页", "page"],
        ["link", "收藏此链接", "link"],
        ["image", "收藏此图片", "image"],
        ["selection", "收藏选中文字及来源", "selection"],
      ] as const) {
        chrome.contextMenus.create({
          id,
          title: "CloudBookmark · " + title,
          contexts: [context],
          documentUrlPatterns: ["https://*/*", "http://*/*"],
        });
      }
      chrome.contextMenus.create({
        id: "sidepanel",
        title: "CloudBookmark · 打开侧栏与当前页批注",
        contexts: ["page", "selection"],
        documentUrlPatterns: ["https://*/*", "http://*/*"],
      });
    });
  });

  async function present(
    tab: chrome.tabs.Tab | undefined,
    info?: chrome.contextMenus.OnClickData,
  ) {
    const kind = info?.menuItemId;
    if (kind === "sidepanel") {
      await openSidePanelForTab(tab);
      return;
    }
    const url =
      kind === "link"
        ? info?.linkUrl
        : kind === "image"
          ? info?.srcUrl
          : info?.pageUrl || tab?.url;
    const title = kind === "link" || kind === "image" ? url : tab?.title;
    await chrome.storage.session.set({
      pending: {
        url,
        title,
        note: kind === "selection" ? info?.selectionText : "",
        created: Date.now(),
      },
    });
    try {
      await chrome.action.openPopup({ windowId: tab?.windowId });
    } catch {
      await chrome.windows.create({
        url: chrome.runtime.getURL("popup.html"),
        type: "popup",
        width: 830,
        height: 670,
      });
    }
  }

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    void present(tab, info);
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === "collect") void present(tab);
    if (command === "open-sidepanel") void openSidePanelForTab(tab);
  });

  // Omnibox "cb" quick search against local cached library metadata.
  chrome.omnibox?.onInputChanged?.addListener((text, suggest) => {
    void (async () => {
      const { libraryCache } = (await chrome.storage.local.get(
        "libraryCache",
      )) as { libraryCache?: { links?: CachedLink[] } };
      const q = text.trim().toLowerCase();
      const words = q ? q.split(/\s+/) : [];
      const links = (libraryCache?.links || []).filter((b) => !b.trashed);
      const matches = links
        .filter((b) =>
          words.every((w) =>
            [b.title, b.url, ...(b.tags || [])]
              .join(" ")
              .toLowerCase()
              .includes(w),
          ),
        )
        .slice(0, 6);
      suggest(
        matches.map((b) => ({
          content: b.url,
          description: `${escapeXml(b.title)} - <url>${escapeXml(b.url)}</url>`,
        })),
      );
    })();
  });

  chrome.omnibox?.onInputEntered?.addListener((text, disposition) => {
    void (async () => {
      const state = await getAuthState();
      const trimmed = text.trim();
      const url = isHttpUrl(trimmed)
        ? trimmed
        : `${state.base}/?q=${encodeURIComponent(trimmed)}`;
      if (disposition === "currentTab") {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (tab?.id) await chrome.tabs.update(tab.id, { url });
        else await chrome.tabs.create({ url });
      } else {
        await chrome.tabs.create({
          url,
          active: disposition === "newForegroundTab",
        });
      }
    })();
  });

  // Periodic offline queue flush & startup resume.
  chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm.name === "cb-queue-flush") {
      void runFlush();
    }
  });
  chrome.runtime.onStartup?.addListener(() => {
    void runFlush();
  });

  // Auto-inject highlighter ONLY on explicitly authorized origins.
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status !== "complete" || !isHttpUrl(tab.url)) return;
    void (async () => {
      const origin = new URL(tab.url!).origin;
      const { authorizedOrigins } = (await chrome.storage.local.get(
        "authorizedOrigins",
      )) as { authorizedOrigins?: string[] };
      if (!authorizedOrigins?.includes(origin)) return;
      const allowed = await chrome.permissions.contains({
        origins: [origin + "/*"],
      });
      if (!allowed) return;
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ["highlighter.js"],
        });
      } catch {
        // Ignore pages where script injection is forbidden by the browser.
      }
    })();
  });

  // Message bridge: content scripts never receive access/refresh tokens.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("cb:")) {
      return;
    }
    void (async () => {
      const state = await getAuthState();
      const acct = accountKey(state.base, state.username);
      try {
        switch (msg.type) {
          case "cb:page-lookup": {
            if (!state.auth) {
              sendResponse({ ok: true, authed: false, item: null, highlights: [] });
              return;
            }
            const api = makeApi(state);
            const data = await api("lookup", { url: msg.url });
            sendResponse({
              ok: true,
              authed: true,
              item: data.item || null,
              highlights: data.highlights || [],
            });
            return;
          }
          case "cb:page-highlight": {
            if (!state.auth) {
              sendResponse({ ok: false, error: "请先在扩展中登录 CloudBookmark" });
              return;
            }
            const api = makeApi(state);
            const url = String(msg.url || "");
            const title = String(msg.title || url);
            const anchor = msg.anchor || {};
            const color = String(msg.color || "yellow");
            const note = typeof msg.note === "string" ? msg.note.trim() : "";
            try {
              const found = await api("lookup", { url });
              let bookmarkId = found.item?.id as string | undefined;
              if (!bookmarkId) {
                const created = await api("bookmarks", {
                  url,
                  title,
                  tags: [],
                  note: "",
                });
                bookmarkId = created.id;
              }
              const hl = await api("highlight", {
                bookmark: bookmarkId,
                exact: anchor.exact,
                prefix: anchor.prefix || "",
                suffix: anchor.suffix || "",
                start: anchor.start,
                end: anchor.end,
                color,
              });
              let annotationId: string | undefined;
              if (note) {
                const ann = await api("annotations", {
                  highlight: hl.id,
                  body: note,
                });
                annotationId = ann.id;
              }
              sendResponse({
                ok: true,
                bookmarkId,
                highlightId: hl.id,
                annotationId,
              });
            } catch (e: any) {
              if (!e?.status) {
                await enqueueOp({
                  accountKey: acct,
                  path: "bookmarks",
                  body: { url, title, tags: [], note: note ? `摘录：${anchor.exact}\n批注：${note}` : `摘录：${anchor.exact}` },
                });
                chrome.alarms?.create("cb-queue-flush", { delayInMinutes: 1 });
                sendResponse({ ok: true, queued: true });
                return;
              }
              sendResponse({ ok: false, error: e.message || "保存高亮失败" });
            }
            return;
          }
          case "cb:page-rebind-highlight": {
            if (!state.auth) {
              sendResponse({ ok: false, error: "请先登录" });
              return;
            }
            const api = makeApi(state);
            const a = msg.anchor || {};
            const res = await api("highlight", {
              id: msg.id,
              exact: a.exact,
              prefix: a.prefix || "",
              suffix: a.suffix || "",
              start: a.start,
              end: a.end,
              color: msg.color || "yellow",
            });
            sendResponse({ ok: true, id: res.id });
            return;
          }
          case "cb:page-annotate": {
            if (!state.auth) {
              sendResponse({ ok: false, error: "请先登录" });
              return;
            }
            const api = makeApi(state);
            const res = await api("annotations", {
              highlight: msg.highlight,
              body: msg.body,
            });
            sendResponse({ ok: true, id: res.id });
            return;
          }
          case "cb:page-remove-highlight": {
            if (!state.auth) {
              sendResponse({ ok: false, error: "请先登录" });
              return;
            }
            const api = makeApi(state);
            await api("remove-highlight", { id: msg.id });
            sendResponse({ ok: true });
            return;
          }
          case "cb:page-remove-annotation": {
            if (!state.auth) {
              sendResponse({ ok: false, error: "请先登录" });
              return;
            }
            const api = makeApi(state);
            await api("remove-annotation", { id: msg.id, version: msg.version });
            sendResponse({ ok: true });
            return;
          }
          case "cb:queue-list": {
            const ops = await listOps(acct);
            sendResponse({ ok: true, ops });
            return;
          }
          case "cb:queue-flush": {
            const res = await runFlush();
            sendResponse({ ok: true, ...res });
            return;
          }
          case "cb:inject-highlighter": {
            if (typeof msg.tabId !== "number") {
              sendResponse({ ok: false, error: "缺少标签页编号" });
              return;
            }
            await chrome.scripting.executeScript({
              target: { tabId: msg.tabId },
              files: ["highlighter.js"],
            });
            sendResponse({ ok: true });
            return;
          }
          default:
            sendResponse({ ok: false, error: "未知消息类型" });
        }
      } catch (e: any) {
        sendResponse({
          ok: false,
          status: e?.status,
          error: e?.message || "操作失败",
        });
      }
    })();
    return true;
  });
});
