import assert from "node:assert/strict";
import test from "node:test";
import { client, NetworkError, type Tokens } from "../packages/domain/client";
import {
  accountKey,
  acknowledge,
  enqueue,
  failOp,
  prepare,
  project,
  retryConflict,
  type LocalState,
} from "../apps/extension/lib/queue";

const acct = accountKey("https://example.test/", "alice");
const bookmark = { url: "https://example.org/page", title: "A", tags: ["one"] };
function fixture(): LocalState {
  return {
    library: {
      folders: [{ id: "folder", title: "工作", parent: null }],
      syncedAt: 123,
      links: [
        {
          ...bookmark,
          id: "saved",
          version: 5,
          note: "",
          collection: null,
          created: "",
          trashed: null,
        },
      ],
    },
    ops: [],
  };
}

test("mirror keeps a stable snapshot, versioned optimistic changes and ordered acknowledgements", () => {
  assert.equal(acct, accountKey("https://example.test", "alice"));
  assert.notEqual(acct, accountKey("https://example.test", "bob"));
  assert.notEqual(acct, accountKey("https://other.test", "alice"));
  const state = fixture();
  enqueue(state, acct, "bookmarks", {
    ...bookmark,
    title: "B",
    id: "saved",
    version: 5,
    collection: "folder",
  });
  enqueue(state, acct, "star", { id: "saved", version: 6, favorite: true });
  enqueue(state, acct, "trash", { id: "saved", version: 7 });
  assert.ok(project(state).links[0].trashed);
  enqueue(state, acct, "restore", { id: "saved", version: 8 });
  assert.deepEqual(
    state.ops.map((o) => o.body.version),
    [5, 6, 7, 8],
  );
  assert.equal(state.library?.links[0].version, 5);
  const result = project(state);
  assert.equal(result.syncedAt, 123);
  assert.equal(result.links[0].collection, "folder");
  assert.equal(result.links[0].favorite, true);
  assert.equal(result.links[0].trashed, null);
  assert.equal(result.links[0].version, 9);
  assert.throws(() =>
    enqueue(state, acct, "trash", { id: "saved", version: 5 }),
  );
  while (state.ops.length) {
    acknowledge(state, state.ops[0].key, "saved");
    assert.deepEqual(project(state), result);
  }
});

test("cold offline create merges edits and stars, cancels locally or uses a real server ID", () => {
  const state: LocalState = { ops: [] };
  assert.equal(project(state).syncedAt, null);
  const id = enqueue(state, acct, "bookmarks", bookmark);
  assert.match(String(id), /^local:/);
  enqueue(state, acct, "bookmarks", {
    ...bookmark,
    id,
    title: "Edited",
    collection: "folder",
  });
  enqueue(state, acct, "star", { id, favorite: true });
  assert.equal(project(state).links[0].favorite, true);
  assert.equal(state.ops.length, 1);
  assert.equal(state.ops[0].body.title, "Edited");
  assert.ok(!Object.hasOwn(state.ops[0].body, "id"));
  const cancelled = structuredClone(state);
  enqueue(cancelled, acct, "trash", { id });
  assert.deepEqual(cancelled.ops, []);
  assert.throws(() => enqueue(cancelled, acct, "restore", { id }));
  prepare(state.ops[0]);
  acknowledge(state, state.ops[0].key, "server");
  assert.equal(state.ops[0].path, "star");
  assert.deepEqual(state.ops[0].body, {
    id: "server",
    favorite: true,
    version: 1,
  });
});

test("uncertain creates replay an identical payload and apply later edits after acknowledgement", () => {
  const state = fixture();
  const id = enqueue(state, acct, "bookmarks", bookmark);
  const op = state.ops[0];
  const wire = structuredClone(prepare(op));
  assert.equal(failOp(state.ops, op.key, new NetworkError(503)), "pending");
  enqueue(state, acct, "bookmarks", { ...bookmark, id, title: "edited" });
  enqueue(state, acct, "star", { id, favorite: true });
  assert.deepEqual(prepare(op), wire);
  acknowledge(state, op.key, "server");
  assert.deepEqual(
    state.ops.map((o) => [o.path, o.body.id, o.body.version]),
    [
      ["bookmarks", "server", 1],
      ["star", "server", 2],
    ],
  );
  assert.equal(project(state).links[0].title, "edited");
});

test("conflict rolls back its overlay and auth pause never resurrects completed writes", () => {
  const state = fixture();
  enqueue(state, acct, "star", { id: "saved", version: 5, favorite: true });
  enqueue(state, acct, "bookmarks", bookmark);
  enqueue(state, acct, "bookmarks", bookmark);
  const [one, two, three] = state.ops;
  failOp(state.ops, one.key, { status: 409, message: "版本冲突" });
  assert.deepEqual(project(state).links.at(-1), state.library?.links[0]);
  acknowledge(state, two.key, "server");
  failOp(state.ops, three.key, { status: 401, message: "登录已过期" });
  assert.deepEqual(
    state.ops.map((o) => o.status),
    ["conflict", "paused_auth"],
  );
});

const tokens = { access: "old", refresh: "refresh" };
for (const status of [0, 401, 403, 408, 500, 503]) {
  test(
    "refresh status " + status + " only clears auth on explicit rejection",
    async (t) => {
      const saved: (Tokens | null)[] = [];
      t.mock.method(
        globalThis,
        "fetch",
        async (url: string, init: RequestInit) => {
          assert.ok(init.signal);
          if (url.endsWith("/refresh")) {
            if (!status) throw new DOMException("Timeout", "TimeoutError");
            return new Response("proxy error", { status });
          }
          return new Response("", { status: 401 });
        },
      );
      const api = client("", tokens, (v) => {
        saved.push(v);
      });
      const denied = status === 401 || status === 403;
      await assert.rejects(api("library"), (e) =>
        denied
          ? (e as any).status === status
          : e instanceof NetworkError && e.status === status,
      );
      assert.deepEqual(saved, denied ? [null] : []);
    },
  );
}

test("renewal preserves the write idempotency key and expires stalled requests", async (t) => {
  const keys: string[] = [];
  const next = { access: "new", refresh: "next" };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/refresh")) return Response.json(next);
    const headers = new Headers(init.headers);
    keys.push(headers.get("Idempotency-Key")!);
    return headers.get("Authorization") === "Bearer old"
      ? new Response("", { status: 401 })
      : Response.json({ id: "created" });
  });
  const api = client("", tokens, () => {});
  await api("bookmarks", bookmark);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  let timeout = 0;
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    timeout = ms;
    return AbortSignal.abort();
  });
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) =>
    init.signal?.throwIfAborted(),
  );
  await assert.rejects(api("library"), NetworkError);
  assert.equal(timeout, 6000);
});

test("dependent operations stop at a conflict until explicitly retried against the refreshed version", () => {
  const state = fixture();
  enqueue(state, acct, "star", { id: "saved", version: 5, favorite: true });
  enqueue(state, acct, "trash", { id: "saved", version: 6 });
  const key = state.ops[0].key;
  failOp(state.ops, key, { status: 409, message: "版本冲突" });
  assert.deepEqual(
    state.ops.map((o) => o.status),
    ["conflict", "conflict"],
  );
  state.library!.links[0].version = 6;
  retryConflict(state, key);
  assert.equal(state.ops[0].body.version, 6);
  assert.notEqual(state.ops[0].key, key);
  assert.equal(state.ops[1].status, "conflict");
});
