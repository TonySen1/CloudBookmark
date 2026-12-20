export type Tokens = { access: string; refresh: string };
export function client(
  base: string,
  initial: Tokens | null,
  save: (v: Tokens | null) => void,
) {
  let auth = initial,
    renew: Promise<void> | undefined;
  async function call(
    path: string,
    body?: unknown,
    key = crypto.randomUUID(),
    retry = true,
  ): Promise<any> {
    const r = await fetch(base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...(auth ? { Authorization: "Bearer " + auth.access } : {}),
        ...(body
          ? { "Content-Type": "application/json", "Idempotency-Key": key }
          : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
    });
    if (r.status === 401 && auth && retry && path !== "refresh") {
      const refresh = auth.refresh;
      await (renew ??= call("refresh", { refresh }, undefined, false)
        .then((v) => {
          auth = v;
          save(v);
        })
        .catch((e) => {
          auth = null;
          save(null);
          throw e;
        })
        .finally(() => {
          renew = undefined;
        }));
      return call(path, body, key, false);
    }
    if (r.ok && (path === "export" || path.startsWith("file/")))
      return r.blob();
    const data = await r.json();
    if (!r.ok)
      throw Object.assign(new Error(data.message || "请求失败"), {
        status: r.status,
        code: data.code,
      });
    return data;
  }
  return call;
}
