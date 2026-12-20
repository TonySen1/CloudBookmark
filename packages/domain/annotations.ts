export const highlightColors = ["yellow", "green", "blue", "pink"] as const;
export type HighlightColor = (typeof highlightColors)[number];
export type Anchor = {
  exact: string;
  prefix: string;
  suffix: string;
  start: number;
  end: number;
};
export type AnchorState = "exact" | "moved" | "ambiguous" | "missing";
export type Located = { start: number; end: number; state: AnchorState };
const CONTEXT = 32;
// Relocate a stored quote in (possibly changed) archived body text:
// 1) verify the original offsets still hold; 2) otherwise search for the quote and
// disambiguate with stored prefix/suffix context; ties stay "ambiguous" for manual rebinding.
export function relocate(body: string, anchor: Anchor): Located {
  const exact = typeof anchor?.exact === "string" ? anchor.exact : "";
  if (!exact) return { start: 0, end: 0, state: "missing" };
  const start = Number(anchor.start),
    end = Number(anchor.end);
  if (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end === start + exact.length &&
    end <= body.length &&
    body.slice(start, end) === exact
  )
    return { start, end, state: "exact" };
  const found: number[] = [];
  let from = 0;
  while (found.length <= 64) {
    const i = body.indexOf(exact, from);
    if (i < 0) break;
    found.push(i);
    from = i + 1;
  }
  if (!found.length) return { start: 0, end: 0, state: "missing" };
  if (found.length === 1)
    return { start: found[0], end: found[0] + exact.length, state: "moved" };
  const prefix = typeof anchor.prefix === "string" ? anchor.prefix.slice(-CONTEXT) : "",
    suffix = typeof anchor.suffix === "string" ? anchor.suffix.slice(0, CONTEXT) : "";
  let best = -1,
    hits: number[] = [];
  for (const i of found) {
    const before = body.slice(Math.max(0, i - prefix.length), i);
    const after = body.slice(i + exact.length, i + exact.length + suffix.length);
    const score =
      (prefix && before === prefix ? 2 : 0) +
      (suffix && after === suffix ? 2 : 0);
    if (score > best) {
      best = score;
      hits = [i];
    } else if (score === best) hits.push(i);
  }
  if (hits.length === 1 && best > 0)
    return { start: hits[0], end: hits[0] + exact.length, state: "moved" };
  return { start: 0, end: 0, state: "ambiguous" };
}
