import type { Folder, Link } from "../../../packages/domain/html";
import { canonicalUrl } from "../../../packages/domain/url";

export type Library = {
  folders: Folder[];
  links: Link[];
  syncedAt: number | null;
};
export type Action = "bookmarks" | "star" | "trash" | "restore";
export type Body = Record<string, unknown>;
export type QueuedOp = {
  key: string;
  accountKey: string;
  path: Action;
  body: Body;
  created: number;
  attempts: number;
  status: "pending" | "paused_auth" | "conflict";
  error?: string;
  // An interrupted create may already have committed. Retry exactly the
  // same payload, then apply any later edits using the returned server ID.
  submitted?: Body;
  cancelled?: boolean;
};

export type LocalState = { library?: Library; ops: QueuedOp[] };

export function accountKey(base: string, username: string) {
  return base.replace(/\/$/, "") + "|" + username;
}

function apply(links: Link[], op: QueuedOp, createdId = "local:" + op.key) {
  const { path, body } = op;
  if (op.cancelled) return;
  if (path === "bookmarks" && !body.id) {
    links.unshift({
      title: "",
      url: "",
      note: "",
      tags: [],
      collection: null,
      trashed: null,
      created: new Date(op.created).toISOString(),
      ...body,
      id: createdId,
      version: 1,
    });
    return;
  }
  const i = links.findIndex((b) => b.id === body.id);
  if (i < 0) return;
  const old = links[i];
  const patch =
    path === "bookmarks"
      ? body
      : path === "star"
        ? { favorite: !!body.favorite }
        : {
            trashed:
              path === "trash" ? new Date(op.created).toISOString() : null,
          };
  links[i] = { ...old, ...patch, version: old.version + 1 };
}

// The last acknowledged snapshot stays intact. Removing a pending operation
// or marking it conflicted automatically rolls its optimistic change back.
export function project({ library, ops }: LocalState): Library {
  const links = library?.links.slice() || [];
  for (const op of ops) if (op.status !== "conflict") apply(links, op);
  return {
    folders: library?.folders || [],
    links,
    syncedAt: library?.syncedAt ?? null,
  };
}

function operation(
  accountKey: string,
  path: Action,
  body: Body,
  created: number,
): QueuedOp {
  return {
    accountKey,
    key: crypto.randomUUID(),
    path,
    body,
    created,
    attempts: 0,
    status: "pending",
  };
}

export function enqueue(
  state: LocalState,
  acct: string,
  path: Action,
  input: Body,
) {
  const body = { ...input };
  if (path === "bookmarks") {
    if (typeof body.url !== "string" || !canonicalUrl(body.url))
      throw Error("仅支持 HTTP 或 HTTPS 网页");
    body.title = String(body.title || "").trim() || new URL(body.url).hostname;
    body.note = String(body.note || "").trim();
    body.collection = body.collection || null;
    body.tags = [
      ...new Set(
        Array.isArray(body.tags)
          ? body.tags.map((v) => String(v).trim()).filter(Boolean)
          : [],
      ),
    ];
  }
  if (typeof body.id === "string" && body.id.startsWith("local:")) {
    const op = state.ops.find(
      (o) =>
        "local:" + o.key === body.id && o.path === "bookmarks" && !o.body.id,
    );
    if (!op) throw Error("书签已同步，请刷新后重试");
    if (path === "trash") {
      if (op.submitted) op.cancelled = true;
      else state.ops.splice(state.ops.indexOf(op), 1);
    } else if (path === "star") op.body.favorite = body.favorite;
    else if (path === "bookmarks") {
      delete body.id;
      delete body.version;
      Object.assign(op.body, body);
    }
    return;
  }
  if (body.id) {
    const link = project(state).links.find((b) => b.id === body.id);
    if (!link || link.version !== body.version)
      throw Error("书签已变动，请刷新后重试");
  } else if (path !== "bookmarks") throw Error("缺少书签编号");
  const created = Math.max(Date.now(), (state.ops.at(-1)?.created || 0) + 1);
  const op = operation(acct, path, body, created);
  state.ops.push(op);
  return body.id || "local:" + op.key;
}

export function prepare(op: QueuedOp) {
  if (String(op.body.id).startsWith("local:"))
    throw Error("无效的本地书签编号");
  if (op.path === "bookmarks" && !op.body.id) {
    op.submitted ??= { ...op.body };
    return op.submitted;
  }
  return op.body;
}

export function acknowledge(state: LocalState, key: string, id: string) {
  const i = state.ops.findIndex((o) => o.key === key);
  if (i < 0) return;
  const [op] = state.ops.splice(i, 1);
  const follow: QueuedOp[] = [];
  if (op.submitted) {
    let version = 1;
    const next = (path: Action, body: Body = {}) =>
      follow.push(
        operation(
          op.accountKey,
          path,
          { ...body, id, version: version++ },
          op.created,
        ),
      );
    if (op.cancelled) next("trash");
    else {
      const { favorite, ...desired } = op.body;
      const { favorite: ignored, ...sent } = op.submitted;
      if (JSON.stringify(desired) !== JSON.stringify(sent))
        next("bookmarks", desired);
      if (favorite) next("star", { favorite: true });
    }
    op.body = { ...op.submitted, favorite: false };
    op.cancelled = false;
  }
  state.library ??= { links: [], folders: [], syncedAt: null };
  apply(state.library.links, op, id);
  state.ops.splice(i, 0, ...follow);
}

export function retryConflict(state: LocalState, key: string) {
  const op = state.ops.find((o) => o.key === key);
  if (!op || op.status !== "conflict") return;
  // A user-initiated retry is a new request against the refreshed version.
  const current = state.library?.links.find((b) => b.id === op.body.id);
  if (current) op.body.version = current.version;
  op.key = crypto.randomUUID();
  op.status = "pending";
  delete op.error;
}

export function pauseForLogin(ops: QueuedOp[]) {
  for (const op of ops) {
    if (op.status !== "pending") continue;
    op.status = "paused_auth";
    op.error = "登录已过期，请重新登录";
  }
}

export function failOp(
  ops: QueuedOp[],
  key: string,
  error: { status?: number; message: string },
) {
  const op = ops.find((o) => o.key === key);
  if (!op) return;
  op.attempts++;
  op.error = error.message;
  if (error.status === 401 || error.status === 403) {
    pauseForLogin(ops);
  } else if (
    error.status &&
    error.status >= 400 &&
    error.status < 500 &&
    ![408, 429].includes(error.status)
  ) {
    op.status = "conflict";
    // A following version can accidentally match the concurrent server edit.
    // Require explicit resolution before applying dependent operations.
    if (op.body.id)
      for (const later of ops.slice(ops.indexOf(op) + 1)) {
        if (later.body.id === op.body.id && later.status === "pending") {
          later.status = "conflict";
          later.error = "同一书签的前序操作存在冲突";
        }
      }
  }
  return op.status;
}
