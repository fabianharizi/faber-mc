// Light / dark / system theme. shadcn's colors switch on the `dark` class
// on <html>; we store the choice in localStorage.
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "theme";
const DEFAULT_THEME: Theme = "dark";
const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

export function getTheme(): Theme {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === "light" || stored === "dark" || stored === "system" ? stored : DEFAULT_THEME;
}

/** Put the right class on <html>. Called at startup and on every change. */
export function applyTheme() {
  const theme = getTheme();
  const dark = theme === "dark" || (theme === "system" && media.matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function setTheme(theme: Theme) {
  localStorage.setItem(STORAGE_KEY, theme);
  applyTheme();
  listeners.forEach((notify) => notify());
}

// Follow the OS when the theme is "system".
media.addEventListener("change", applyTheme);

/** React hook: the current theme, re-rendering when it changes. */
export function useTheme(): Theme {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, getTheme);
}
