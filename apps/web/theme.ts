import { useState } from "react";
export type ThemePref = "light" | "dark" | "system";
const KEY = "theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
export function themePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" || v === "system" ? v : "system";
}
// The preference stays in this browser; data-theme always holds the resolved theme.
export function applyTheme(pref: ThemePref = themePref()) {
  const dark = pref === "dark" || (pref === "system" && media.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
media.addEventListener("change", () => {
  if (themePref() === "system") applyTheme("system");
});
export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, set] = useState<ThemePref>(themePref);
  return [
    pref,
    (p) => {
      localStorage.setItem(KEY, p);
      applyTheme(p);
      set(p);
    },
  ];
}
