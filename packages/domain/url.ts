// Canonical key used to group duplicate bookmarks and to validate merges.
// Scheme, "www." prefix, fragment, trailing slash, parameter order and tracking
// parameters are ignored; paths keep their case and all other parameters stay.
const tracking =
  /^(utm_[a-z0-9_]*|fbclid|gclid|dclid|yclid|msclkid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok)$/i;
export function canonicalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "") || "/";
    const query = [...u.searchParams.entries()]
      .filter(([k]) => !tracking.test(k))
      .sort(([ak, av], [bk, bv]) =>
        ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : ak < bk ? -1 : 1,
      );
    const search = new URLSearchParams(query).toString();
    return (
      "https://" + host + (u.port ? ":" + u.port : "") + path +
      (search ? "?" + search : "")
    );
  } catch {
    return null;
  }
}
