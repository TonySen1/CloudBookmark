import { client, type Tokens } from "../../../packages/domain/client";

export type QueuedOp = {
  key: string;
  accountKey: string;
  path: string;
  body: Record<string, unknown>;
  created: number;
  attempts: number;
  status: "pending" | "paused_auth" | "conflict";
  error?: string;
};

const DB_NAME = "cloudbookmark-queue";
const STORE = "ops";

export function accountKey(base: string, username: string) {
  return `${base.replace(/\/$/, "")}|${username}`;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function enqueueOp(
  op: Omit<QueuedOp, "key" | "created" | "attempts" | "status"> & {
    key?: string;
    created?: number;
  },
): Promise<QueuedOp> {
  const db = await openDB();
  try {
    const record: QueuedOp = {
      key: op.key || crypto.randomUUID(),
      accountKey: op.accountKey,
      path: op.path,
      body: op.body,
      created: op.created || Date.now(),
      attempts: 0,
      status: "pending",
    };
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    await txDone(tx);
    return record;
  } finally {
    db.close();
  }
}

export async function listOps(acct?: string): Promise<QueuedOp[]> {
  const db = await openDB();
  try {
    const items = await new Promise<QueuedOp[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as QueuedOp[]) || []);
      req.onerror = () => reject(req.error);
    });
    return items
      .filter((x) => !acct || x.accountKey === acct)
      .sort((a, b) => a.created - b.created);
  } finally {
    db.close();
  }
}

export async function removeOp(key: string): Promise<void> {
  const db = await openDB();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    await txDone(tx);
  } finally {
    db.close();
  }
}

async function putOp(record: QueuedOp): Promise<void> {
  const db = await openDB();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function retryOp(key: string): Promise<void> {
  const db = await openDB();
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const req = store.get(key);
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const rec = req.result as QueuedOp | undefined;
        if (rec) {
          rec.status = "pending";
          delete rec.error;
          store.put(rec);
        }
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function resumeAuthOps(acct: string): Promise<void> {
  const items = await listOps(acct);
  for (const op of items) {
    if (op.status === "paused_auth") {
      op.status = "pending";
      delete op.error;
      await putOp(op);
    }
  }
}

export async function flushQueue(
  base: string,
  auth: Tokens | null,
  username: string,
  saveTokens: (t: Tokens | null) => void,
): Promise<{ sent: number; ops: QueuedOp[] }> {
  const acct = accountKey(base, username);
  if (!auth || !base || !username) return { sent: 0, ops: await listOps(acct) };
  const api = client(base.replace(/\/$/, ""), auth, saveTokens);
  const items = await listOps(acct);
  let sent = 0;
  let scheduleRetry = false;
  for (const op of items) {
    if (op.status !== "pending") continue;
    try {
      await api(op.path, op.body, op.key as `${string}-${string}-${string}-${string}-${string}`);
      await removeOp(op.key);
      sent++;
    } catch (e: any) {
      const status = Number(e?.status || 0);
      if (status === 401) {
        for (const other of items) {
          if (other.status === "pending") {
            other.status = "paused_auth";
            other.error = e?.message || "登录已过期，请重新登录";
            await putOp(other);
          }
        }
        break;
      }
      if (status === 409) {
        op.status = "conflict";
        op.attempts += 1;
        op.error = e?.message || "版本或请求冲突";
        await putOp(op);
        continue;
      }
      op.attempts += 1;
      op.error = e?.message || "网络不可用";
      await putOp(op);
      scheduleRetry = true;
    }
  }
  if (scheduleRetry && typeof chrome !== "undefined" && chrome.alarms) {
    chrome.alarms.create("cb-queue-flush", { delayInMinutes: 1 });
  }
  return { sent, ops: await listOps(acct) };
}
