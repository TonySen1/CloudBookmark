export type Tokens = { access: string; refresh: string };
export class NetworkError extends Error {
  readonly code = "NETWORK_ERROR";
  constructor(
    readonly status = 0,
    cause?: unknown,
  ) {
    super("无法连接书签服务，请检查网络或稍后重试", { cause });
  }
}

export function client(
  base: string,
  initial: Tokens | null,
  save: (v: Tokens | null) => void | Promise<void>,
  coordinate?: (
    current: Tokens,
    refresh: () => Promise<Tokens>,
  ) => Promise<Tokens>,
) {
  let auth = initial,
    renew: Promise<void> | undefined;
  async function refresh(current: Tokens): Promise<Tokens> {
    try {
      const next = await call(
        "refresh",
        { refresh: current.refresh },
        undefined,
        false,
      );
      if (!next?.access || !next?.refresh) throw new NetworkError();
      await save(next);
      return next;
    } catch (e: any) {
      if (e.status === 401 || e.status === 403) {
        auth = null;
        await save(null);
      }
      throw e;
    }
  }

  async function call(
    path: string,
    body?: unknown,
    key: string = crypto.randomUUID(),
    retry = true,
  ): Promise<any> {
    const current = auth;
    const transfer = /^(import|export|file\/|backups\/)/.test(path);
    const signal = AbortSignal.timeout(transfer ? 120_000 : 6000);
    const payload = body ? JSON.stringify(body) : undefined;
    let r: Response;
    try {
      r = await fetch(base + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          ...(auth ? { Authorization: "Bearer " + auth.access } : {}),
          ...(body
            ? { "Content-Type": "application/json", "Idempotency-Key": key }
            : {}),
        },
        body: payload,
        signal,
        redirect: "error",
      });
    } catch (e) {
      throw new NetworkError(0, e);
    }
    if (r.status === 401 && current && retry && path !== "refresh") {
      if (auth === current) {
        await (renew ??= (
          coordinate
            ? coordinate(current, () => refresh(current))
            : refresh(current)
        )
          .then((next) => {
            auth = next;
          })
          .finally(() => {
            renew = undefined;
          }));
      }
      return call(path, body, key, false);
    }
    if (r.status >= 500 || r.status === 408) throw new NetworkError(r.status);
    let data;
    try {
      if (r.ok && (path === "export" || path.startsWith("file/")))
        return await r.blob();
      data = await r.json();
    } catch (e) {
      if (r.ok) throw new NetworkError(0, e);
      // Keep the HTTP status even when a proxy returns a non-JSON 401/403.
    }
    if (!r.ok)
      throw Object.assign(new Error(data?.message || "请求失败"), {
        status: r.status,
        code: data?.code,
      });
    return data;
  }
  return call;
}
