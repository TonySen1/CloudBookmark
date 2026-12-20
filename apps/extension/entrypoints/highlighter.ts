import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import {
  highlightColors,
  relocate,
  type Anchor,
  type AnchorState,
  type HighlightColor,
} from "../../../packages/domain/annotations";

type StoredHighlight = {
  id: string;
  exact: string;
  prefix: string;
  suffix: string;
  start_offset: number;
  end_offset: number;
  color: HighlightColor;
};

const COLOR_HEX: Record<HighlightColor, string> = {
  yellow: "#f6d76b",
  green: "#8ad6a0",
  blue: "#86b8f8",
  pink: "#f4a4c0",
};

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT"]);

export default defineUnlistedScript(() => {
  const win = window as unknown as { __cbHighlighterLoaded?: boolean };
  if (win.__cbHighlighterLoaded) return;
  win.__cbHighlighterLoaded = true;

  let states: Record<string, AnchorState> = {};

  function ensureStyle() {
    if (document.getElementById("cb-hl-style")) return;
    const style = document.createElement("style");
    style.id = "cb-hl-style";
    style.textContent = `
mark.cb-hl {
  border-radius: 3px;
  padding: 0 1px;
  color: inherit;
  cursor: pointer;
}
mark.cb-hl-yellow { background: rgba(246, 215, 107, 0.45); }
mark.cb-hl-green { background: rgba(138, 214, 160, 0.45); }
mark.cb-hl-blue { background: rgba(134, 184, 248, 0.45); }
mark.cb-hl-pink { background: rgba(244, 164, 192, 0.45); }
mark.cb-hl-pulse { outline: 2px solid #dfc790; outline-offset: 2px; }
`;
    (document.head || document.documentElement).appendChild(style);
  }

  function unwrapMarks() {
    const marks = document.querySelectorAll("mark.cb-hl");
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    }
  }

  function collectTextNodes(): {
    nodes: Array<{ node: Text; start: number; end: number }>;
    text: string;
  } {
    const root = document.body;
    if (!root) return { nodes: [], text: "" };
    const nodes: Array<{ node: Text; start: number; end: number }> = [];
    const parts: string[] = [];
    let offset = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest("#cb-highlighter-root"))
          return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let current = walker.nextNode();
    while (current) {
      const textNode = current as Text;
      const val = textNode.nodeValue || "";
      nodes.push({ node: textNode, start: offset, end: offset + val.length });
      parts.push(val);
      offset += val.length;
      current = walker.nextNode();
    }
    return { nodes, text: parts.join("") };
  }

  function selectionToAnchor(): Anchor | null {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const startEl =
      range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement
        : (range.startContainer as Element | null);
    if (
      startEl?.closest("#cb-highlighter-root, input, textarea, [contenteditable='true']")
    ) {
      return null;
    }
    const { nodes, text } = collectTextNodes();
    if (!nodes.length) return null;

    function pointOffset(container: Node, innerOffset: number): number | null {
      if (container.nodeType === Node.TEXT_NODE) {
        const entry = nodes.find((n) => n.node === container);
        return entry ? entry.start + innerOffset : null;
      }
      // Element container: find first text node at or after innerOffset
      const ref = container.childNodes[innerOffset];
      for (const n of nodes) {
        if (ref) {
          if (
            ref.compareDocumentPosition(n.node) &
              Node.DOCUMENT_POSITION_FOLLOWING ||
            ref === n.node ||
            ref.contains(n.node)
          ) {
            return n.start;
          }
        } else if (
          container.contains(n.node) ||
          container.compareDocumentPosition(n.node) &
            Node.DOCUMENT_POSITION_FOLLOWING
        ) {
          return n.start;
        }
      }
      return null;
    }

    const exact = sel.toString();
    if (!exact.trim() || exact.length > 4000) return null;
    let start = pointOffset(range.startContainer, range.startOffset);
    let end = pointOffset(range.endContainer, range.endOffset);
    if (start === null || end === null || end < start) {
      const idx = text.indexOf(exact);
      if (idx < 0) return null;
      start = idx;
      end = idx + exact.length;
    } else if (text.slice(start, end) !== exact) {
      const near = text.indexOf(exact, Math.max(0, start - 64));
      if (near >= 0) {
        start = near;
        end = near + exact.length;
      } else {
        const fallback = text.indexOf(exact);
        if (fallback < 0) return null;
        start = fallback;
        end = fallback + exact.length;
      }
    }
    const prefix = text.slice(Math.max(0, start - 64), start);
    const suffix = text.slice(end, Math.min(text.length, end + 64));
    return { exact, prefix, suffix, start, end };
  }

  function applyHighlightRange(
    start: number,
    end: number,
    color: HighlightColor,
    id: string,
  ) {
    const { nodes } = collectTextNodes();
    const hits = nodes.filter((n) => n.end > start && n.start < end);
    // Wrap from last node to first so earlier splits don't invalidate offsets.
    for (let i = hits.length - 1; i >= 0; i--) {
      const entry = hits[i];
      const localStart = Math.max(0, start - entry.start);
      const localEnd = Math.min(
        entry.node.nodeValue?.length || 0,
        end - entry.start,
      );
      if (localEnd <= localStart) continue;
      let target = entry.node;
      if (localEnd < (target.nodeValue?.length || 0)) {
        target.splitText(localEnd);
      }
      if (localStart > 0) {
        target = target.splitText(localStart);
      }
      const mark = document.createElement("mark");
      mark.className = `cb-hl cb-hl-${color}`;
      mark.dataset.cbHl = id;
      target.parentNode?.insertBefore(mark, target);
      mark.appendChild(target);
    }
  }

  async function refreshHighlights() {
    ensureStyle();
    unwrapMarks();
    states = {};
    const resp = (await chrome.runtime.sendMessage({
      type: "cb:page-lookup",
      url: location.href,
    })) as { ok?: boolean; highlights?: StoredHighlight[] } | undefined;
    const list = resp?.ok ? resp.highlights || [] : [];
    if (!list.length) return;
    const { text } = collectTextNodes();
    const resolved: Array<{ h: StoredHighlight; start: number; end: number }> =
      [];
    for (const h of list) {
      const loc = relocate(text, {
        exact: h.exact,
        prefix: h.prefix || "",
        suffix: h.suffix || "",
        start: h.start_offset,
        end: h.end_offset,
      });
      states[h.id] = loc.state;
      if (loc.state === "exact" || loc.state === "moved") {
        resolved.push({ h, start: loc.start, end: loc.end });
      }
    }
    resolved.sort((a, b) => b.start - a.start);
    for (const item of resolved) {
      applyHighlightRange(item.start, item.end, item.h.color, item.h.id);
    }
  }

  // Shadow DOM floating selection toolbar
  let host: HTMLDivElement | null = null;
  let toolbar: HTMLDivElement | null = null;
  let noteBox: HTMLDivElement | null = null;
  let noteInput: HTMLInputElement | null = null;
  let statusEl: HTMLDivElement | null = null;
  let activeAnchor: Anchor | null = null;
  let activeColor: HighlightColor = "yellow";

  function ensureToolbar() {
    if (host && document.body?.contains(host)) return;
    host = document.createElement("div");
    host.id = "cb-highlighter-root";
    host.style.cssText =
      "position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
<style>
  .cb-bar {
    position: fixed;
    display: none;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: #222325;
    color: #eeeef0;
    border: 1px solid #3c3e44;
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.45);
    font: 12px/1.3 "Segoe UI", "Microsoft YaHei", sans-serif;
    pointer-events: auto;
  }
  .cb-bar.open { display: flex; flex-direction: column; align-items: stretch; }
  .cb-row { display: flex; align-items: center; gap: 6px; }
  .cb-swatch {
    width: 18px; height: 18px; border-radius: 50%; border: 2px solid transparent;
    cursor: pointer; padding: 0;
  }
  .cb-swatch:hover { transform: scale(1.1); border-color: #fff; }
  .cb-btn {
    border: 1px solid #4c4e55; background: #2f3136; color: #eeeef0;
    border-radius: 5px; padding: 3px 8px; cursor: pointer; font: inherit;
  }
  .cb-btn:hover { background: #3e4047; }
  .cb-btn.gold { background: #dfc790; color: #1b1b1d; border-color: #dfc790; font-weight: 600; }
  .cb-note { display: none; gap: 6px; align-items: center; margin-top: 2px; }
  .cb-note.open { display: flex; }
  .cb-note input {
    width: 180px; padding: 4px 6px; border-radius: 4px;
    border: 1px solid #4c4e55; background: #18191b; color: #eeeef0; font: inherit;
  }
  .cb-msg { font-size: 11px; color: #dfc790; display: none; }
  .cb-msg.open { display: block; }
</style>
<div class="cb-bar" part="toolbar">
  <div class="cb-row">
    ${highlightColors
      .map(
        (c) =>
          `<button type="button" class="cb-swatch" data-color="${c}" title="高亮 (${c})" style="background:${COLOR_HEX[c]}"></button>`,
      )
      .join("")}
    <button type="button" class="cb-btn" data-action="note">批注</button>
    <button type="button" class="cb-btn" data-action="close" title="关闭">×</button>
  </div>
  <div class="cb-note">
    <input type="text" placeholder="输入批注内容…" />
    <button type="button" class="cb-btn gold" data-action="save-note">保存</button>
  </div>
  <div class="cb-msg"></div>
</div>`;
    toolbar = shadow.querySelector(".cb-bar");
    noteBox = shadow.querySelector(".cb-note");
    noteInput = shadow.querySelector("input");
    statusEl = shadow.querySelector(".cb-msg");

    const submitHighlight = async (color: HighlightColor, note?: string) => {
      if (!activeAnchor) return;
      if (statusEl) {
        statusEl.textContent = "保存中…";
        statusEl.classList.add("open");
      }
      const res = (await chrome.runtime.sendMessage({
        type: "cb:page-highlight",
        url: location.href,
        title: document.title || location.href,
        anchor: activeAnchor,
        color,
        note,
      })) as { ok?: boolean; queued?: boolean; error?: string } | undefined;
      if (!res?.ok) {
        if (statusEl) {
          statusEl.textContent = res?.error || "保存失败";
          statusEl.classList.add("open");
        }
        return;
      }
      window.getSelection()?.removeAllRanges();
      hideToolbar();
      await refreshHighlights();
    };

    shadow.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const color = target.dataset.color as HighlightColor | undefined;
      if (color) {
        activeColor = color;
        void submitHighlight(color);
        return;
      }
      const action = target.dataset.action;
      if (action === "note") {
        noteBox?.classList.toggle("open");
        noteInput?.focus();
      } else if (action === "save-note") {
        void submitHighlight(activeColor, noteInput?.value || "");
      } else if (action === "close") {
        hideToolbar();
      }
    });

    (document.body || document.documentElement).appendChild(host);
  }

  function hideToolbar() {
    toolbar?.classList.remove("open");
    noteBox?.classList.remove("open");
    statusEl?.classList.remove("open");
    if (noteInput) noteInput.value = "";
    activeAnchor = null;
  }

  function showToolbarAt(rect: DOMRect) {
    ensureToolbar();
    if (!toolbar) return;
    const left = Math.max(8, Math.min(window.innerWidth - 260, rect.left));
    const top = Math.max(8, rect.bottom + 8);
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
    toolbar.classList.add("open");
  }

  document.addEventListener("mouseup", (e) => {
    if ((e.target as HTMLElement | null)?.closest?.("#cb-highlighter-root")) {
      return;
    }
    setTimeout(() => {
      const anchor = selectionToAnchor();
      if (!anchor) {
        hideToolbar();
        return;
      }
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      activeAnchor = anchor;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      showToolbarAt(rect);
    }, 10);
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return;
    if (msg.type === "cb:refresh-highlights") {
      void refreshHighlights().then(() => sendResponse({ ok: true, states }));
      return true;
    }
    if (msg.type === "cb:scroll-to-highlight") {
      const el = document.querySelector(`mark[data-cb-hl="${msg.id}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("cb-hl-pulse");
        setTimeout(() => el.classList.remove("cb-hl-pulse"), 1800);
        sendResponse({ ok: true, found: true });
      } else {
        sendResponse({ ok: true, found: false });
      }
      return;
    }
    if (msg.type === "cb:get-anchor-states") {
      sendResponse({ ok: true, states, selection: selectionToAnchor() });
      return;
    }
  });

  void refreshHighlights();
});
