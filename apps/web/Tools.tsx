import React, { useEffect, useState } from "react";
import { X, Download, History, Paperclip } from "lucide-react";
import { Reader } from "./Reader";
import type { Link } from "../../packages/domain/html";
import type { client } from "../../packages/domain/client";
function file(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function Preview({ api, doc }: { api: ReturnType<typeof client>; doc: any }) {
  const [src, set] = useState(""),
    [error, show] = useState("");
  useEffect(() => {
    let active = true,
      url = "";
    api("file/" + doc.id)
      .then((blob) => {
        if (active) {
          url = URL.createObjectURL(blob);
          set(url);
        }
      })
      .catch((e) => show(e.message));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc.id]);
  if (!src) return <p>{error || "正在载入…"}</p>;
  return (
    <div style={{ marginTop: 12 }}>
      {doc.mime.startsWith("image/") ? (
        <img alt={doc.title} src={src} />
      ) : doc.mime.startsWith("video/") ? (
        <video controls src={src} />
      ) : doc.mime.startsWith("audio/") ? (
        <audio controls src={src} />
      ) : (
        <iframe width="100%" height="400" title={doc.title} src={src} />
      )}
    </div>
  );
}
export function Tools({
  api,
  target,
  close,
  reload,
}: {
  api: ReturnType<typeof client>;
  target: Link | "backup";
  close: () => void;
  reload: () => Promise<void>;
}) {
  const [info, set] = useState<any>(),
    [message, say] = useState(""),
    [busy, wait] = useState(false),
    [selection, choose] = useState(""),
    [password, pass] = useState("");
  const [preview, view] = useState(""),
    [revision, freeze] = useState("");
  const route = target === "backup" ? "backups" : "docs/" + target.id;
  async function update() {
    set(await api(route));
  }
  useEffect(() => {
    const load = () => update().catch((e) => say(e.message));
    load();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, []);
  async function run(fn: () => Promise<any>) {
    say("");
    wait(true);
    try {
      await fn();
      await update();
    } catch (e: any) {
      say(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <dialog
      className={
        "tool" +
        (Array.isArray(info) && info.some((d: any) => d.body) ? " wide" : "")
      }
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onCancel={close}
    >
      <div className="bar">
        <h2>{target === "backup" ? "备份与恢复" : "归档与附件"}</h2>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {!info ? (
        <p>正在读取…</p>
      ) : target === "backup" ? (
        <>
          <section>
            <strong>
              {info.backup_error
                ? "备份异常"
                : info.dirty_since
                  ? "等待备份"
                  : info.backup_time
                    ? "已备份"
                    : "等待首次变更"}
            </strong>
            <p>
              {info.backup_error ||
                (info.backup_time
                  ? "上次备份 " + new Date(info.backup_time).toLocaleString()
                  : "修改书签后会自动保存快照")}
            </p>
            <p>
              当前版本 {info.revision} · 已备份 {info.backed_up ?? "—"}
            </p>
          </section>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api("backups/run", {});
                say("本地快照已写入");
              })
            }
          >
            立即备份
          </button>
          <h3>历史版本 · {info.versions.length}</h3>
          {selection ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  await api("backups/restore", {
                    id: selection,
                    password,
                    revision,
                  });
                  await reload();
                  pass("");
                  choose("");
                  say("恢复成功，已保留恢复前的快照");
                });
              }}
            >
              <strong>
                确认恢复{" "}
                {new Date(Number(selection.slice(0, 13))).toLocaleString()}{" "}
                的书签库？
              </strong>
              <p>
                当前合集、书签、回收站和附件将被替换。操作前自动保存一个版本。
              </p>
              <input
                type="password"
                aria-label="管理员密码"
                placeholder="输入管理员密码"
                required
                value={password}
                onChange={(e) => pass(e.target.value)}
              />
              <div className="bar">
                <button className="danger" disabled={busy}>
                  确认恢复
                </button>
                <button
                  type="button"
                  onClick={() => {
                    pass("");
                    choose("");
                  }}
                >
                  取消
                </button>
              </div>
            </form>
          ) : (
            info.versions.map((id: string) => (
              <div className="history" key={id}>
                <span>
                  {new Date(Number(id.slice(0, 13))).toLocaleString()}
                </span>
                <button
                  onClick={() => {
                    freeze(info.revision);
                    choose(id);
                  }}
                >
                  <History />
                  恢复
                </button>
              </div>
            ))
          )}
        </>
      ) : (
        <>
          <h3>{target.title}</h3>
          <label className="attach">
            <Paperclip size={16} />
            添加附件
            <input
              hidden
              type="file"
              disabled={busy}
              accept=".pdf,.jpg,.jpeg,.png,.gif,.mp4,.mp3"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f)
                  run(async () => {
                    if (f.size > 23 * 1024 * 1024)
                      throw Error("当前单文件上限为 23 MiB");
                    const data = await new Promise<string>((ok, no) => {
                      const r = new FileReader();
                      r.onload = () => ok(String(r.result).split(",")[1]);
                      r.onerror = no;
                      r.readAsDataURL(f);
                    });
                    await api("upload", { id: target.id, name: f.name, data });
                    say("附件已保存");
                  });
              }}
            />
          </label>
          {info.map((d: any) => (
            <section key={d.id}>
              <strong>{d.title || d.url}</strong>
              <p>
                {d.state === "queued"
                  ? "等待处理"
                  : d.state === "failed"
                    ? d.error
                    : "已归档 · " + new Date(d.changed).toLocaleString()}
              </p>
              {d.state === "failed" && (
                <button onClick={() => run(() => api("retry", { id: d.id }))}>
                  重试
                </button>
              )}
              {d.state === "failed" &&
                ["已阻止非公网地址", "代理返回 Fake-IP"].includes(d.error) &&
                d.url && (
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          "仅此次重试使用 Google 加密 DNS。网页及跳转目标的域名将发送至 Google，不包含路径和查询参数。是否继续？",
                        )
                      )
                        run(() => api("retry", { id: d.id, doh: true }));
                    }}
                  >
                    使用加密 DNS 重试一次
                  </button>
                )}
              {d.digest && (
                <button onClick={() => view(preview === d.id ? "" : d.id)}>
                  {preview === d.id ? "关闭预览" : "预览附件"}
                </button>
              )}
              {preview === d.id && <Preview api={api} doc={d} />}
              {d.digest && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      file(
                        await api("file/" + d.id),
                        d.url ? "archive.pdf" : d.title,
                      ),
                    )
                  }
                >
                  <Download />
                  下载文件
                </button>
              )}
              {d.body && (
                <>
                  <button
                    onClick={() =>
                      file(
                        new Blob(
                          [
                            '<!doctype html><meta charset="utf-8"><pre style="white-space:pre-wrap">' +
                              d.body
                                .replaceAll("&", "&amp;")
                                .replaceAll("<", "&lt;") +
                              "</pre>",
                          ],
                          { type: "text/html" },
                        ),
                        "archive.html",
                      )
                    }
                  >
                    <Download />
                    离线正文
                  </button>
                  <Reader api={api} bookmark={target.id} doc={d} />
                </>
              )}
            </section>
          ))}
        </>
      )}
    </dialog>
  );
}
