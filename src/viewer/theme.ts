// The viewer's colours: the system's light or dark, or one the reviewer
// picks with `t`, kept across reloads. The video in the stage keeps its own.

export type Theme = "system" | "light" | "dark";

const KEY = "reel-theme";
const NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
const systemDark = matchMedia("(prefers-color-scheme: dark)");

let theme: Theme = read();

function read(): Theme {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

/** Sets `data-theme` on the page to the colours in use; theme.css keys its dark ones on it. */
function apply(): void {
  const dark = theme === "dark" || (theme === "system" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** Applies the saved theme, and follows the system's while it is the one in use. */
export function startTheme(): void {
  apply();
  systemDark.addEventListener("change", apply);
}

/** Moves to the next theme, system, light, dark, and saves it. */
export function nextTheme(): Theme {
  theme = NEXT[theme];
  if (theme === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, theme);
  apply();
  return theme;
}
