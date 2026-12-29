import { type LocalState, type QueuedOp } from "./queue";

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("cloudbookmark-queue", 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      const ops = db.objectStoreNames.contains("ops")
        ? req.transaction!.objectStore("ops")
        : db.createObjectStore("ops", { keyPath: "key" });
      ops.createIndex("account", "accountKey");
      db.createObjectStore("libraries");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Read the mirror and pending overlay together. Acknowledging a request updates
// the snapshot and retires its idempotency key in the same transaction.
export async function localState(
  acct: string,
  change?: (state: LocalState) => void,
  mirror: "read" | "write" | "skip" = "read",
): Promise<LocalState> {
  const db = await openDB();
  try {
    return await new Promise<LocalState>((resolve, reject) => {
      const tx = db.transaction(
        ["libraries", "ops"],
        change ? "readwrite" : "readonly",
      );
      const libraries = tx.objectStore("libraries"),
        ops = tx.objectStore("ops");
      const snapshot = mirror === "skip" ? undefined : libraries.get(acct);
      const items = ops.index("account").getAll(acct);
      let state: LocalState;
      items.onsuccess = () => {
        try {
          const records: QueuedOp[] = items.result;
          state = {
            library: snapshot?.result,
            ops: records.sort((a, b) => a.created - b.created),
          };
          if (!change) return;
          const original = new Map(
            records.map((o) => [o.key, JSON.stringify(o)]),
          );
          change(state);
          if (mirror === "write") {
            if (!state.library) libraries.delete(acct);
            else libraries.put(state.library, acct);
          }
          for (const op of state.ops) {
            if (JSON.stringify(op) !== original.get(op.key)) ops.put(op);
            original.delete(op.key);
          }
          for (const key of original.keys()) ops.delete(key);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve(state);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
