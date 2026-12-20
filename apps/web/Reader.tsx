import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  highlightColors,
  relocate,
} from "../../packages/domain/annotations";
import type { client } from "../../packages/domain/client";
type Api = ReturnType<typeof client>;
type Annotation = {
  id: string;
  body: string;
  version: number;
  created: string;
  updated: string;
};
type Highlight = {
  id: string;
  bookmark: string;
  document: string;
  url: string;
  exact: string;
  prefix: string;
  suffix: string;
  start_offset: number;
  end_offset: number;
  color: string;
  created: string;
  updated: string;
  annotations: Annotation[];
};
type Selection = {
  exact: string;
  prefix: string;
  suffix: string;
  start: number;
  end: number;
};
const colorLabels: Record<string, string> = {
  yellow: "黄色高亮",
  green: "绿色高亮",
  blue: "蓝色高亮",
  pink: "粉色高亮",
};
function offsetIn(root: HTMLElement, node: Node, offset: number) {
  try {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return -1;
  }
}
function readSelection(root: HTMLElement, body: string): Selection | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;
  const exact = range.toString();
  if (!exact.trim()) return null;
  const start = offsetIn(root, range.startContainer, range.startOffset);
  const end = offsetIn(root, range.endContainer, range.endOffset);
  if (start < 0 || end <= start || end - start !== exact.length) return null;
  if (body.slice(start, end) !== exact) return null;
  return {
    exact,
    prefix: body.slice(Math.max(0, start - 32), start),
    suffix: body.slice(end, end + 32),
    start,
    end,
  };
}
type Segment = { text: string; mark?: { id: string; color: string } };
function segmentsOf(
  body: string,
  marks: { id: string; color: string; start: number; end: number }[],
): Segment[] {
  const points = new Set<number>([0, body.length]);
  for (const m of marks) {
    points.add(m.start);
    points.add(m.end);
  }
  const sorted = [...points].sort((a, b) => a - b);
  const out: Segment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i],
      b = sorted[i + 1];
    if (b <= a) continue;
    const hit = marks.find((m) => m.start <= a && m.end >= b);
    out.push({
      text: body.slice(a, b),
      mark: hit ? { id: hit.id, color: hit.color } : undefined,
    });
  }
  return out;
}
export function Reader({
  api,
  bookmark,
  doc,
}: {
  api: Api;
  bookmark: string;
  doc: { id: string; body: string };
}) {
  const body = doc.body;
  const reader = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Highlight[]>([]);
  const [active, setActive] = useState("");
  const [pending, setPending] = useState<Selection | null>(null);
  const [bar, setBar] = useState<{ x: number; y: number } | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState("");
  const [editingText, setEditingText] = useState("");
  const load = useCallback(async () => {
    const result = await api("highlights/" + bookmark);
    setItems(result.items || []);
  }, [bookmark]);
  useEffect(() => {
    load().catch((e) => setMessage(e.message));
    setPending(null);
    setBar(null);
  }, [doc.id, load]);
  async function act(fn: () => Promise<any>, done?: string) {
    setWorking(true);
    setMessage("");
    try {
      await fn();
      await load();
      if (done) setMessage(done);
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setWorking(false);
    }
  }
  function onMouseUp() {
    const root = reader.current;
    if (!root) return;
    const found = readSelection(root, body);
    if (!found) {
      setBar(null);
      setPending(null);
      return;
    }
    const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    setPending(found);
    setBar({ x: rect.left + rect.width / 2, y: rect.bottom + 8 });
  }
  function create(color: string) {
    if (!pending) return;
    const anchor = pending;
    act(async () => {
      await api("highlight", { bookmark, document: doc.id, ...anchor, color });
      window.getSelection()?.removeAllRanges();
      setPending(null);
      setBar(null);
    }, "已添加高亮");
  }
  function jump(id: string) {
    setActive(id);
    reader.current
      ?.querySelector('[data-hl="' + id + '"]')
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  const located = useMemo(
    () =>
      items
        .filter((h) => h.document === doc.id)
        .map((h) => ({
          h,
          at: relocate(body, {
            exact: h.exact,
            prefix: h.prefix,
            suffix: h.suffix,
            start: h.start_offset,
            end: h.end_offset,
          }),
        })),
    [items, doc.id, body],
  );
  const marks = useMemo(
    () =>
      located
        .filter((x) => x.at.state === "exact" || x.at.state === "moved")
        .map((x) => ({
          id: x.h.id,
          color: x.h.color,
          start: x.at.start,
          end: x.at.end,
        })),
    [located],
  );
  const segments = useMemo(() => segmentsOf(body, marks), [body, marks]);
  return (
    <>
      <div className="reader-layout">
        <div
          className="reader"
          ref={reader}
          onMouseUp={onMouseUp}
          onKeyUp={onMouseUp}
        >
          {segments.map((seg, i) =>
            seg.mark ? (
              <mark
                key={i}
                data-hl={seg.mark.id}
                className={
                  "hl " +
                  seg.mark.color +
                  (active === seg.mark.id ? " active" : "")
                }
                onClick={() => jump(seg.mark!.id)}
              >
                {seg.text}
              </mark>
            ) : (
              <React.Fragment key={i}>{seg.text}</React.Fragment>
            ),
          )}
        </div>
        <div className="annotation-side" role="region" aria-label="批注侧栏">
          <div className="side-head">
            <strong>批注 {located.length}</strong>
            <small>选中正文文字可添加高亮</small>
          </div>
          {message && (
            <p className="side-msg" role="status">
              {message}
            </p>
          )}
          {!located.length && (
            <p className="side-empty">
              选中左侧正文文字，点颜色即可添加高亮与文字批注。
            </p>
          )}
          {located.map(({ h, at }) => (
            <div
              key={h.id}
              className={"hl-card" + (active === h.id ? " active" : "")}
              data-color={h.color}
            >
              <div className="hl-card-head">
                <span
                  className={"hl-dot " + h.color}
                  aria-hidden="true"
                />
                <blockquote className="hl-quote">{h.exact}</blockquote>
                <button
                  title="删除高亮"
                  disabled={working}
                  onClick={() => {
                    if (confirm("删除此高亮及其全部批注？"))
                      act(() => api("remove-highlight", { id: h.id }));
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              {at.state === "moved" && (
                <small className="hl-state">
                  正文已变化，已按上下文重新定位
                </small>
              )}
              {(at.state === "ambiguous" || at.state === "missing") && (
                <div className="hl-pending">
                  <small className="hl-state warn">
                    待定位：
                    {at.state === "ambiguous"
                      ? "引文出现多次"
                      : "正文中未找到引文"}
                  </small>
                  {pending && (
                    <button
                      disabled={working}
                      onClick={() => {
                        const anchor = pending;
                        act(
                          () =>
                            api("highlight", {
                              id: h.id,
                              ...anchor,
                              color: h.color,
                            }),
                          "已重新绑定所选文字",
                        );
                      }}
                    >
                      重新绑定所选文字
                    </button>
                  )}
                </div>
              )}
              {h.annotations.map((a) =>
                editing === a.id ? (
                  <div key={a.id} className="ann-item">
                    <textarea
                      aria-label="编辑批注"
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                    />
                    <div className="actions">
                      <button
                        disabled={working || !editingText.trim()}
                        onClick={() =>
                          act(async () => {
                            await api("annotations", {
                              id: a.id,
                              version: a.version,
                              body: editingText,
                            });
                            setEditing("");
                          }, "批注已更新")
                        }
                      >
                        保存
                      </button>
                      <button onClick={() => setEditing("")}>取消</button>
                    </div>
                  </div>
                ) : (
                  <div key={a.id} className="ann-item">
                    <p>{a.body}</p>
                    <div className="actions">
                      <button
                        title="编辑批注"
                        disabled={working}
                        onClick={() => {
                          setEditing(a.id);
                          setEditingText(a.body);
                        }}
                      >
                        编辑
                      </button>
                      <button
                        title="删除批注"
                        disabled={working}
                        onClick={() => {
                          if (confirm("删除这条批注？"))
                            act(() =>
                              api("remove-annotation", {
                                id: a.id,
                                version: a.version,
                              }),
                            );
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ),
              )}
              <div className="ann-add">
                <textarea
                  aria-label="添加批注"
                  placeholder="添加批注…"
                  value={drafts[h.id] || ""}
                  onChange={(e) =>
                    setDrafts({ ...drafts, [h.id]: e.target.value })
                  }
                />
                <button
                  disabled={working || !(drafts[h.id] || "").trim()}
                  onClick={() =>
                    act(async () => {
                      await api("annotations", {
                        highlight: h.id,
                        body: drafts[h.id],
                      });
                      setDrafts({ ...drafts, [h.id]: "" });
                    }, "批注已添加")
                  }
                >
                  添加批注
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {bar && pending && (
        <div
          className="selection-bar"
          role="toolbar"
          aria-label="高亮所选文字"
          style={{ left: bar.x, top: bar.y }}
        >
          <small>高亮</small>
          {highlightColors.map((c) => (
            <button
              key={c}
              type="button"
              className={"swatch " + c}
              title={colorLabels[c]}
              aria-label={colorLabels[c]}
              disabled={working}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => create(c)}
            />
          ))}
        </div>
      )}
    </>
  );
}
