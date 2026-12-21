// Apply the saved theme before first paint, without requiring inline scripts.
try {
  const pref = localStorage.getItem("theme");
  const dark =
    pref === "dark" ||
    ((!pref || pref === "system") &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
} catch {}
