import { createElement, X, type IconNode } from "lucide";
import { el } from "./stage.ts";

export function iconButton(icon: IconNode, label: string, run: () => void): HTMLButtonElement {
  const button = el("button", "icon-button");
  button.title = button.ariaLabel = label;
  button.append(createElement(icon, { width: 17, height: 17, "aria-hidden": "true" }));
  button.addEventListener("click", run);
  return button;
}

export const help = el("dialog", "shortcuts");
help.ariaLabel = "Keyboard shortcuts";
const heading = el("div", "comment-head");
heading.append(
  el("strong", "spacer", help.ariaLabel),
  iconButton(X, "Close", () => help.close()),
);
help.append(heading);

const bindings = new Map<string, HTMLButtonElement>();

export function describe(keys: string, label: string): void {
  const row = el("div", "shortcut");
  row.append(el("span", "", label), el("kbd", "", keys));
  help.append(row);
}

export function bind(key: string, button: HTMLButtonElement, alias?: string): HTMLButtonElement {
  bindings.set(key, button);
  if (alias) bindings.set(alias, button);
  const primary =
    key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key.replace("Arrow", "");
  const keys = alias ? `${primary} / ${alias.toUpperCase()}` : primary;
  describe(keys, button.title);
  button.title += ` (${keys})`;
  return button;
}

export function bindIcon(
  key: string,
  icon: IconNode,
  label: string,
  run: () => void,
): HTMLButtonElement {
  return bind(key, iconButton(icon, label, run));
}

/** How long the first key of a two-key binding such as `yy` waits for the second. */
const SEQUENCE_MS = 1000;
let last = { key: "", at: 0 };

export function shortcut(event: KeyboardEvent): void {
  const key = event.shiftKey && event.key.startsWith("Arrow") ? `Shift + ${event.key}` : event.key;
  // Not `event.timeStamp`: keys come from the viewer's and the video's documents, each with its own clock.
  const now = Date.now();
  const sequence = now - last.at < SEQUENCE_MS ? bindings.get(last.key + key) : undefined;
  // A finished sequence starts no new one: `yyy` copies once.
  last = sequence ? { key: "", at: 0 } : { key, at: now };
  const button = sequence ?? bindings.get(key);
  // A hidden button has nothing to act on, such as Copy all with no comments.
  if (!button || button.hidden) return;
  event.preventDefault();
  button.click();
}
