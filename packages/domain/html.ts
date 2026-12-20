import { Parser } from "htmlparser2";
export type Folder = { id: string; title: string; parent: string | null };
export type Link = {
  id: string;
  url: string;
  icon?: string | null;
  favorite?: boolean;
  summary?: string;
  cover?: string;
  archive_error?: string | null;
  archive?: "ready" | "failed" | "queued";
  raindrop?: { favorite?: boolean; excerpt?: string; cover?: string };
  title: string;
  note: string;
  collection: string | null;
  tags: string[];
  trashed: string | null;
  created: string;
  version: number;
  remind_at?: string | null;
};
// Retain small raster icons and same-origin icon URLs only.
export function siteIcon(value: unknown, page: string): string | null {
  if (typeof value !== "string" || !value || value.length > 131072) return null;
  if (
    /^data:image\/(png|gif|jpeg|webp|x-icon|vnd\.microsoft\.icon|ico);base64,[a-z0-9+/]+={0,2}$/i.test(
      value,
    )
  )
    return value;
  try {
    const origin = new URL(page).origin;
    const u = new URL(value, page);
    if (
      /^https?:$/.test(u.protocol) &&
      u.origin === origin &&
      !u.username &&
      !u.password &&
      value.length < 2048
    )
      return u.href;
  } catch {}
  return null;
}
export function parseHTML(source: string) {
  const folders: Folder[] = [],
    links: Partial<Link>[] = [];
  const stack: (string | null)[] = [];
  let current: string | null = null,
    pending: string | null = null,
    field = "",
    content = "",
    attrs: Record<string, string> = {};
  const parser = new Parser({
    onopentag(name, a) {
      if (name === "dl") {
        stack.push(current);
        current = pending ?? current;
        pending = null;
      }
      if (name === "a" || name === "h3" || name === "dd") {
        field = name;
        content = "";
        attrs = a;
      }
      if (name === "dt") finish();
    },
    ontext(s) {
      if (field) content += s;
    },
    onclosetag(name) {
      if (name === field) finish();
      if (name === "dl") {
        finish();
        current = stack.pop() ?? null;
      }
    },
  });
  function finish() {
    if (field === "h3") {
      pending = crypto.randomUUID();
      folders.push({
        id: pending,
        title: content.trim() || "未命名",
        parent: current,
      });
    }
    if (field === "a") {
      const remind = attrs["data-remind-at"]
        ? new Date(attrs["data-remind-at"])
        : null;
      links.push({
        url: attrs.href,
        icon:
          siteIcon(attrs.icon, attrs.href) ??
          siteIcon(attrs.icon_uri, attrs.href),
        title: content.trim() || attrs.href,
        note: attrs["data-note"] || "",
        tags: (attrs.tags || "").split(",").filter(Boolean),
        collection: current,
        remind_at:
          remind && !Number.isNaN(remind.getTime())
            ? remind.toISOString()
            : null,
      });
    }
    if (field === "dd" && links.length) links.at(-1)!.note = content.trim();
    field = "";
  }
  parser.end(source);
  finish();
  return { folders, links };
}
function esc(s: string) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export function exportHTML(folders: Folder[], links: Link[]) {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>CloudBookmark</TITLE>",
    "<H1>CloudBookmark</H1>",
  ];
  function visit(id: string | null) {
    lines.push("<DL><p>");
    for (const b of links)
      if (b.collection === id && !b.trashed)
        lines.push(
          '<DT><A HREF="' +
            esc(b.url) +
            (b.icon ? '" ICON="' + esc(b.icon) : "") +
            '" TAGS="' +
            esc(b.tags.join(",")) +
            '" DATA-NOTE="' +
            esc(b.note) +
            (b.remind_at
              ? '" DATA-REMIND-AT="' +
                esc(
                  typeof b.remind_at === "string"
                    ? b.remind_at
                    : new Date(b.remind_at).toISOString(),
                )
              : "") +
            '">' +
            esc(b.title) +
            "</A>",
        );
    for (const f of folders)
      if (f.parent === id) {
        lines.push("<DT><H3>" + esc(f.title) + "</H3>");
        visit(f.id);
      }
    lines.push("</DL><p>");
  }
  visit(null);
  return lines.join("\n");
}
