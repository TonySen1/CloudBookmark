import { defineBackground } from "wxt/utils/define-background";
import { NetworkError } from "../../../packages/domain/client";
import { canonicalUrl } from "../../../packages/domain/url";
import { accountKey, project } from "../lib/queue";
import { localState } from "../lib/cache";
import { stored, session as getAuthState, extensionClient as makeApi, keyOf } from "../lib/session";
import { configureSync, periodic, sync, clearCache, writeBookmark, manageQueue } from "../lib/sync";

type CachedLink = {
  title: string;
  url: string;
  tags: string[];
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

async function runFlush(onlyQueue = false) {
  const state = await getAuthState();
  if (!state.auth || !state.username) return;
  const acct = keyOf(state);
  await sync(acct, { onlyPending: onlyQueue });
}

export default defineBackground(() => {
  chrome.runtime.onInstalled.addListener(() => {
    void configureSync();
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
      const { libraryCache, base, username, auth } = await stored("libraryCache", "base", "username", "auth");
      if (!auth || !base || !username || libraryCache?.accountKey !== accountKey(base, username)) return suggest([]);
      const q = text.trim().toLowerCase();
      const words = q ? q.split(/\s+/) : [];
      const links: CachedLink[] = libraryCache.links;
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

  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === "cb-queue-flush") void runFlush(true).catch(() => {});
    if (name === periodic) void runFlush().catch(() => {});
  });
  chrome.runtime.onStartup.addListener(() => {
    void configureSync().then((enabled) => runFlush(!enabled)).catch(() => {});
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.backgroundSync) void configureSync();
    if (changes.base || changes.username || (changes.auth && !changes.auth.newValue)) {
      void getAuthState().then(async (active) => {
        const base = changes.base ? changes.base.oldValue : active.base;
        const username = changes.username ? changes.username.oldValue : active.username;
        if (typeof username !== "string" || typeof base !== "string" || !username) return;
        const previous = accountKey(base, username);
        if (keyOf(active) !== previous || !active.auth) await clearCache(previous);
      });
    }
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
        if (/^cb:(queue-|cache-|bookmark-write)/.test(msg.type)) {
          if (!_sender.url?.startsWith(chrome.runtime.getURL("")) || !state.auth || (msg.accountKey && acct !== msg.accountKey))
            throw Error("请重新登录");
        }
        switch (msg.type) {
          case "cb:page-lookup": {
            if (!state.auth) {
              sendResponse({ ok: true, authed: false, item: null, highlights: [] });
              return;
            }
            const api = makeApi(state);
            const data = await api("lookup", { url: msg.url }).catch(async (error) => {
              if (!(error instanceof NetworkError)) throw error;
              const key = canonicalUrl(msg.url);
              const item = project(await localState(acct)).links.find((l) => !l.trashed && key && canonicalUrl(l.url) === key);
              return { item, highlights: [] };
            });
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
              if (e instanceof NetworkError) {
                await writeBookmark(acct, "bookmarks", { url, title, tags: [], note: "摘录：" + anchor.exact + (note ? "\n批注：" + note : "") });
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
          case "cb:bookmark-write":
            sendResponse({ ok: true, id: await writeBookmark(acct, msg.path, msg.body) });
            return;
          case "cb:cache-clear":
            await clearCache(acct);
            sendResponse({ ok: true });
            return;
          case "cb:queue-list":
            sendResponse({ ok: true, ops: (await localState(acct, undefined, "skip")).ops });
            return;
          case "cb:queue-remove":
          case "cb:queue-retry":
            await manageQueue(acct, msg.key, msg.type === "cb:queue-retry");
            sendResponse({ ok: true });
            return;
          case "cb:queue-flush":
            sendResponse({ ok: true, ...await sync(acct, {resume: msg.resume === true}) });
            return;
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
