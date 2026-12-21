// The viewer's keyboard shortcuts: each runs an action its button also runs,
// and the help dialog lists them with their keys.

export type Action = {
  /** `event.key`, `Shift + ` before an arrow, or two keys pressed in turn such as `yy`. */
  key: string;
  /** A second key for the same action. */
  alias?: string;
  /** What it does: the help's text, the button's name. */
  label: string;
  run(): void;
  /** Whether its button can act now, as Copy all cannot with no comments. */
  enabled?(): boolean;
};

/** Mouse and editing keys the help lists, which no button stands for. */
export const NOTES: [keys: string, label: string][] = [
  ["Shift + click", "Toggle target"],
  ["Ctrl / Cmd + Enter", "Save comment"],
  ["Enter", "Open focused finding"],
  ["Esc", "Close or clear selection"],
];

/**
 * The keys as the help and a button's tooltip show them: `Space`, `Left`,
 * `n / j`, `End / G`. Letters keep the case that triggers them.
 */
export function keysOf(action: Action): string {
  return [action.key, action.alias]
    .filter((key) => key !== undefined)
    .map((key) => (key === " " ? "Space" : key.replace("Arrow", "")))
    .join(" / ");
}

/** A button's tooltip: its name and its keys. */
export function titleOf(action: Action): string {
  return `${action.label} (${keysOf(action)})`;
}

/** How long the first key of a two-key binding such as `yy` waits for the second. */
const SEQUENCE_MS = 1000;

/** Runs the action bound to the key pressed; one per keyboard, as the viewer has. */
export function keyboard(actions: readonly Action[]): (event: KeyboardEvent) => void {
  const bindings = new Map<string, Action>();
  for (const action of actions) {
    bindings.set(action.key, action);
    if (action.alias) bindings.set(action.alias, action);
  }
  let last = { key: "", at: 0 };
  return (event) => {
    const key =
      event.shiftKey && event.key.startsWith("Arrow") ? `Shift + ${event.key}` : event.key;
    // Not `event.timeStamp`: keys come from the viewer's and the video's documents, each with its own clock.
    const now = Date.now();
    const sequence = now - last.at < SEQUENCE_MS ? bindings.get(last.key + key) : undefined;
    // A finished sequence starts no new one: `yyy` copies once.
    last = sequence ? { key: "", at: 0 } : { key, at: now };
    const action = sequence ?? bindings.get(key);
    if (!action || action.enabled?.() === false) return;
    event.preventDefault();
    action.run();
  };
}
