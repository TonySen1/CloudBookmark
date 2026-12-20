import React, { useState } from "react";
import { X } from "lucide-react";
import type { Folder } from "../../../../packages/domain/html";
export type TabItem = { url: string; title: string };
export function WindowTabs({
  tabs,
  ignored,
  folders,
  path,
  current,
  busy,
  cancel,
  submit,
  error,
}: {
  tabs: TabItem[];
  ignored: number;
  folders: Folder[];
  path: (f: Folder) => string;
  current?: string;
  busy: boolean;
  cancel: () => void;
  submit: (items: TabItem[], id: string) => void;
  error: string;
}) {
  const [checked, pick] = useState(new Set(tabs.map((t) => t.url)));
  const selected = tabs.filter((t) => checked.has(t.url));
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={cancel}
      className="window-tabs"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(
            selected,
            String(new FormData(e.currentTarget).get("collection") || ""),
          );
        }}
      >
        <header>
          <h2>收藏当前窗口</h2>
          <button type="button" title="关闭" onClick={cancel}>
            <X />
          </button>
        </header>
        {error && <div role="status">{error}</div>}
        <label>
          保存到合集
          <select name="collection" defaultValue={current || ""}>
            <option value="">未分类</option>
            {folders.map((f) => (
              <option value={f.id} key={f.id}>
                {path(f)}
              </option>
            ))}
          </select>
        </label>
        <label className="choice">
          <input
            type="checkbox"
            checked={selected.length === tabs.length}
            onChange={() =>
              pick(
                checked.size === tabs.length
                  ? new Set()
                  : new Set(tabs.map((t) => t.url)),
              )
            }
          />
          全选 · 已选 {selected.length} / {tabs.length}
        </label>
        <div className="tab-list">
          {tabs.map((t) => (
            <label className="choice" key={t.url} title={t.url}>
              <input
                type="checkbox"
                checked={checked.has(t.url)}
                onChange={() => {
                  const copy = new Set(checked);
                  if (copy.has(t.url)) copy.delete(t.url);
                  else copy.add(t.url);
                  pick(copy);
                }}
              />
              <div>
                <strong>{t.title}</strong>
                <small>{new URL(t.url).host}</small>
              </div>
            </label>
          ))}
        </div>
        <small>
          已过滤 {ignored} 个重复或不支持的页面。目标合集中已有的网址将跳过。
        </small>
        <footer>
          <button type="button" onClick={cancel}>
            取消
          </button>
          <button className="gold" disabled={!selected.length || busy}>
            保存 {selected.length} 个页面
          </button>
        </footer>
      </form>
    </dialog>
  );
}
