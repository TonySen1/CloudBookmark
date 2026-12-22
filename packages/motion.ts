/* <!-- Lucian UX/UI Prompt #006 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#006 --> */
import { useLayoutEffect, useRef } from "react";
import "./motion.css";

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const ease = "cubic-bezier(.2,.8,.2,1)";

// Keep the ink in its own clipping layer so labels and focus rings stay intact.
document.addEventListener(
  "click",
  (event) => {
    if (reduced.matches || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>(
      "button:is(.primary,.gold,.sp-btn,.cb-s-btn)",
    );
    if (!button || button.disabled) return;
    const rect = button.getBoundingClientRect();
    const x = event.detail ? event.clientX - rect.left : rect.width / 2;
    const y = event.detail ? event.clientY - rect.top : rect.height / 2;
    const far = Math.hypot(
      Math.max(x, rect.width - x),
      Math.max(y, rect.height - y),
    );
    const layer = document.createElement("span");
    layer.className = "cb-ink";
    layer.setAttribute("aria-hidden", "true");
    const ink = layer.appendChild(document.createElement("span"));
    ink.style.left = x + "px";
    ink.style.top = y + "px";
    button.append(layer);
    ink.animate(
      [
        { transform: "scale(0)", opacity: 0.9 },
        { transform: "scale(" + (far / 10 + 0.4) + ")", opacity: 1 },
      ],
      { duration: 750, easing: ease, fill: "forwards" },
    );
    const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 450,
      delay: 300,
    });
    fade.onfinish = fade.oncancel = () => layer.remove();
  },
  true,
);

// Relative coordinates keep scrolling independent from sorting and layout changes.
// Bound the work even when the library has thousands of items.
export function useListMotion(
  items: readonly { id: string }[],
  layout: string,
  scope: string,
) {
  const ref = useRef<HTMLDivElement>(null);
  const positions = useRef(
    new Map<Element, { x: number; y: number; width: number }>(),
  );
  const previousWidth = useRef(0);
  const previousScope = useRef(scope);
  const order = items
    .slice(0, 48)
    .map((item) => item.id)
    .join(",");

  useLayoutEffect(() => {
    const root = ref.current;
    const old = positions.current;
    positions.current = new Map();
    const changed = previousScope.current !== scope;
    previousScope.current = scope;
    if (!root || reduced.matches) return;
    // A transform on individual fragments can rebalance the entire CSS
    // multicolumn container on every frame. Composite the group instead.
    if (root.classList.contains("masonry")) {
      const fade = root.animate([{ opacity: 0.6 }, { opacity: 1 }], {
        duration: 260,
        easing: ease,
      });
      return () => fade.cancel();
    }
    const active: Animation[] = [];
    const bounds = root.getBoundingClientRect();
    const scrollTop = root.scrollTop;
    const maxTravel = innerHeight * 0.8;
    // A resize invalidates the old columns. Never fly a wide row out of the viewport.
    if (previousWidth.current !== root.clientWidth) old.clear();
    previousWidth.current = root.clientWidth;
    const nodes = Array.from(
      { length: Math.min(root.children.length, 48) },
      (_, i) => root.children[i],
    );
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      positions.current.set(node, {
        x: rect.left - bounds.left,
        y: rect.top - bounds.top + scrollTop,
        width: rect.width,
      });
    }
    for (const [i, node] of nodes.entries()) {
      const start = old.get(node);
      const end = positions.current.get(node)!;
      const dx = start ? start.x - end.x : 0;
      const dy = start ? start.y - end.y : 0;
      const enter =
        changed ||
        !start ||
        Math.abs(dy) > maxTravel ||
        start.x + end.width > bounds.width + 1;
      if ((enter && i >= 18) || (!enter && !dx && !dy)) continue;
      active.push(
        node.animate(
          enter
            ? [
                { opacity: 0, transform: "translateY(14px) scale(.985)" },
                { opacity: 1, transform: "none" },
              ]
            : [
                { transform: "translate(" + dx + "px," + dy + "px)" },
                { transform: "none" },
              ],
          {
            duration: enter ? 370 : 420,
            delay: enter ? Math.min(i, 10) * 27 : 0,
            easing: ease,
            fill: "backwards",
          },
        ),
      );
    }
    return () => {
      for (const animation of active) animation.cancel();
    };
  }, [layout, order, scope]);
  return ref;
}
