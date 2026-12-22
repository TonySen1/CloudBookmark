import React, { useEffect, useRef, useState } from "react";
import {
  X,
  CheckSquare,
  FolderInput,
  Tag,
  Trash2,
  RotateCcw,
  Download,
} from "lucide-react";
import { exportHTML, type Link, type Folder } from "../../packages/domain/html";
import type { client } from "../../packages/domain/client";
type Op = "move" | "add-tags" | "remove-tags" | "trash" | "restore";
type Menu = { x: number; y: number; link?: Link; folder?: Folder };
type Options = {
  shown: Link[];
  folders: Folder[];
  scope: string;
  api: ReturnType<typeof client>;
  busy: boolean;
  refresh: () => Promise<void>;
  say: (s: string) => void;
  editLink: (b: Link) => void;
  editFolder: (f: Folder) => void;
  child: (f: Folder) => void;
  path: (f: Folder) => string;
};
export function useOrganize({
  shown,
  folders,
  scope,
  api,
  busy,
  refresh,
  say,
  editLink,
  editFolder,
  child,
  path,
}: Options) {
  const [mode, enable] = useState(false),
    [ids, pick] = useState<string[]>([]),
    [menu, pop] = useState<Menu>(),
    [batch, ask] = useState<{ op: Op; items: Link[] }>(),
    [error, warn] = useState(""),
    [working, set] = useState(false);
  const drag = useRef<{ folder?: Folder; items?: Link[] }>({});
  const anchor = useRef<string | undefined>(undefined);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = shown.filter((b) => ids.includes(b.id));
  function reset() {
    pick([]);
    enable(false);
    anchor.current = undefined;
    pop(undefined);
  }
  useEffect(reset, [scope]);
  useEffect(() => {
    if (!menu && !mode) return;
    const dismiss = () => pop(undefined);
    function key(e: KeyboardEvent) {
      if (e.key === "Escape" && !batch) {
        if (menu) dismiss();
        else reset();
      }
    }
    document.addEventListener("keydown", key);
    window.addEventListener("click", dismiss);
    window.addEventListener("resize", dismiss);
    document.addEventListener("scroll", dismiss, true);
    if (menu && menuRef.current) {
      const el = menuRef.current;
      el.style.left =
        Math.max(4, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + "px";
      el.style.top =
        Math.max(4, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + "px";
      el.querySelector("button")?.focus({ preventScroll: true });
    }
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener("click", dismiss);
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [menu, mode, batch]);
  function toggle(b: Link, shift = false) {
    enable(true);
    const i = shown.findIndex((x) => x.id === anchor.current),
      j = shown.indexOf(b);
    if (shift && i >= 0)
      pick([
        ...new Set([
          ...ids,
          ...shown.slice(Math.min(i, j), Math.max(i, j) + 1).map((x) => x.id),
        ]),
      ]);
    else
      pick(ids.includes(b.id) ? ids.filter((k) => k !== b.id) : [...ids, b.id]);
    anchor.current = b.id;
  }
  function request(op: Op, items = selected) {
    warn("");
    ask({ op, items });
  }
  async function commit(op: Op, items: Link[], extra: object = {}) {
    if (working || busy) return;
    set(true);
    try {
      const result = await api("batch", {
        items: items.map(({ id, version }) => ({ id, version })),
        op,
        ...extra,
      });
      ask(undefined);
      reset();
      await refresh();
      say("已处理 " + result.count + " 条书签");
    } catch (e: any) {
      if (batch) warn(e.message);
      else say(e.message);
    } finally {
      set(false);
    }
  }
  function download(items: Link[]) {
    const used = new Set<string>();
    for (const b of items) {
      let id = b.collection;
      while (id) {
        used.add(id);
        id = folders.find((f) => f.id === id)?.parent || null;
      }
    }
    const html = exportHTML(
      folders.filter((f) => used.has(f.id)),
      items,
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = "CloudBookmark-selected.html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function arrange(f: Folder, target: Folder, place: string) {
    if (working || busy) return;
    set(true);
    try {
      await api("arrange", { id: f.id, target: target.id, place });
      await refresh();
      say("合集位置已更新");
    } catch (e: any) {
      say(e.message);
    } finally {
      set(false);
    }
  }
  function context(e: React.MouseEvent, entry: Partial<Menu>) {
    e.preventDefault();
    e.stopPropagation();
    pop({ x: e.clientX, y: e.clientY, ...entry });
  }
  function start(e: React.DragEvent, b: Link | Folder) {
    if (working || busy) {
      e.preventDefault();
      return;
    }
    drag.current =
      "url" in b
        ? { items: ids.includes(b.id) ? selected : [b] }
        : { folder: b };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-cloudbookmark", "move");
  }
  function location(e: React.DragEvent) {
    const rect = e.currentTarget.getBoundingClientRect(),
      y = (e.clientY - rect.top) / rect.height;
    return drag.current.folder
      ? y < 0.25
        ? "before"
        : y > 0.75
          ? "after"
          : "inside"
      : "inside";
  }
  function target(folder?: Folder) {
    return {
      onDragOver(e: React.DragEvent<HTMLButtonElement>) {
        const d = drag.current;
        if (!d.items && (!d.folder || !folder || folder === d.folder)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        e.currentTarget.dataset.drop = location(e);
      },
      onDragLeave(e: React.DragEvent<HTMLButtonElement>) {
        delete e.currentTarget.dataset.drop;
      },
      onDrop(e: React.DragEvent<HTMLButtonElement>) {
        e.preventDefault();
        delete e.currentTarget.dataset.drop;
        const d = drag.current,
          place = location(e);
        drag.current = {};
        if (d.folder && folder && d.folder !== folder)
          arrange(d.folder, folder, place);
        if (d.items)
          commit("move", d.items, { collection: folder?.id || null });
      },
    };
  }
  const b = menu?.link,
    f = menu?.folder;
  const siblings = folders.filter((x) => x.parent === f?.parent),
    idx = f ? siblings.indexOf(f) : -1;
  const group = b && ids.includes(b.id) ? selected : b ? [b] : [];
  const trash = !!selected[0]?.trashed;
  const locked = busy || working;
  return {
    mode,
    toggleMode: () => (mode ? reset() : enable(true)),
    folder: (f: Folder) => ({
      ...target(f),
      draggable: true,
      onDragStart: (e: React.DragEvent) => start(e, f),
      onDragEnd: () => {
        drag.current = {};
      },
      onContextMenu: (e: React.MouseEvent) => context(e, { folder: f }),
    }),
    unsorted: target(),
    entry: (b: Link) => ({
      draggable: !b.trashed,
      "data-selected": ids.includes(b.id),
      onClick: (e: React.MouseEvent) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          toggle(b, e.shiftKey);
        }
      },
      onDragStart: (e: React.DragEvent) => start(e, b),
      onDragEnd: () => {
        drag.current = {};
      },
      onContextMenu: (e: React.MouseEvent) => context(e, { link: b }),
    }),
    check: (b: Link) =>
      mode && (
        <input
          type="checkbox"
          className="pick"
          aria-label={"选择 " + b.title}
          checked={ids.includes(b.id)}
          onChange={(e) => toggle(b, (e.nativeEvent as MouseEvent).shiftKey)}
        />
      ),
    trigger: (
      <button
        title={mode ? "退出多选" : "多选书签"}
        aria-pressed={mode}
        onClick={() => (mode ? reset() : enable(true))}
      >
        <CheckSquare />
      </button>
    ),
    toolbar: mode && (
      <div className="selection">
        <label>
          <input
            type="checkbox"
            checked={!!shown.length && selected.length === shown.length}
            onChange={(e) =>
              pick(e.target.checked ? shown.map((b) => b.id) : [])
            }
          />
          全选当前结果
        </label>
        <strong>已选 {selected.length} 条</strong>
        {selected.length > 0 &&
          (trash ? (
            <button disabled={locked} onClick={() => request("restore")}>
              <RotateCcw />
              恢复
            </button>
          ) : (
            <>
              <button disabled={locked} onClick={() => request("move")}>
                <FolderInput />
                移动
              </button>
              <button disabled={locked} onClick={() => request("add-tags")}>
                <Tag />
                添加标签
              </button>
              <button disabled={locked} onClick={() => request("remove-tags")}>
                移除标签
              </button>
              <button onClick={() => download(selected)}>
                <Download />
                导出
              </button>
              <button
                disabled={locked}
                className="danger"
                onClick={() => request("trash")}
              >
                <Trash2 />
                移至回收站
              </button>
            </>
          ))}
        <button title="取消选择" onClick={reset}>
          <X />
        </button>
      </div>
    ),
    overlays: (
      <>
        {menu && (
          <div
            ref={menuRef}
            className="context"
            role="group"
            aria-label="操作菜单"
            onContextMenu={(e) => e.preventDefault()}
          >
            {f && (
              <>
                <button onClick={() => child(f)}>新建子合集</button>
                <button onClick={() => editFolder(f)}>编辑或移动合集</button>
                <button
                  disabled={idx <= 0}
                  onClick={() => arrange(f, siblings[idx - 1], "before")}
                >
                  上移
                </button>
                <button
                  disabled={idx === siblings.length - 1}
                  onClick={() => arrange(f, siblings[idx + 1], "after")}
                >
                  下移
                </button>
                {f.parent && (
                  <button
                    onClick={() =>
                      arrange(
                        f,
                        folders.find((x) => x.id === f.parent)!,
                        "after",
                      )
                    }
                  >
                    移出上级合集
                  </button>
                )}
              </>
            )}
            {b && (
              <>
                <button
                  onClick={() =>
                    window.open(b.url, "_blank", "noopener,noreferrer")
                  }
                >
                  新标签页打开
                </button>
                <button
                  onClick={() =>
                    navigator.clipboard
                      .writeText(b.url)
                      .then(() => say("已复制网址"))
                      .catch(() => say("无法写入剪贴板"))
                  }
                >
                  复制网址
                </button>
                <button onClick={() => toggle(b)}>
                  {ids.includes(b.id) ? "取消选中" : "选中书签"}
                </button>
                {b.trashed ? (
                  <button onClick={() => request("restore", group)}>
                    恢复 {group.length} 条
                  </button>
                ) : (
                  <>
                    <button onClick={() => editLink(b)}>编辑书签</button>
                    <button onClick={() => request("move", group)}>
                      移动 {group.length} 条到…
                    </button>
                    <button onClick={() => request("add-tags", group)}>
                      添加标签
                    </button>
                    <button
                      className="danger"
                      onClick={() => request("trash", group)}
                    >
                      移至回收站（{group.length}）
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
        {batch && (
          <dialog
            ref={(el) => {
              if (el && !el.open) el.showModal();
            }}
            onCancel={() => ask(undefined)}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const values = new FormData(e.currentTarget);
                commit(batch.op, batch.items, {
                  collection:
                    values.get("collection") === "none"
                      ? null
                      : values.get("collection"),
                  tags: String(values.get("tags") || "")
                    .split(/[,，]/)
                    .map((t) => t.trim())
                    .filter(Boolean),
                });
              }}
            >
              <h2>
                {
                  {
                    move: "移动书签",
                    trash: "移至回收站",
                    restore: "恢复书签",
                    "add-tags": "添加标签",
                    "remove-tags": "移除标签",
                  }[batch.op]
                }{" "}
                · {batch.items.length} 条
              </h2>
              <p className="truncate">
                {batch.items
                  .slice(0, 3)
                  .map((b) => b.title)
                  .join("、")}
              </p>
              {batch.op === "move" && (
                <label>
                  目标合集
                  <select name="collection" required defaultValue="">
                    <option value="" disabled>
                      请选择
                    </option>
                    <option value="none">未分类</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {path(f)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {batch.op.endsWith("tags") && (
                <label>
                  标签
                  <input
                    name="tags"
                    placeholder="用逗号分隔多个标签"
                    required
                  />
                </label>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="bar">
                <button type="button" onClick={() => ask(undefined)}>
                  取消
                </button>
                <button disabled={locked} className="primary">
                  确认
                </button>
              </div>
            </form>
          </dialog>
        )}
      </>
    ),
  };
}
