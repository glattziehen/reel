import type { Session } from "../session.ts";
import { keysOf, NOTES } from "../shortcuts.ts";
import { useStore } from "../store.ts";
import { Dialog, DialogPopup, DialogTitle } from "./coss/dialog.tsx";

/** Every shortcut with its keys; modal, so keys pressed while it shows do nothing else. */
export function ShortcutsDialog({ session }: { session: Session }) {
  const { dialog } = useStore(session.view);
  const rows: [string, string][] = [
    ...Object.values(session.actions).map((action): [string, string] => [
      keysOf(action),
      action.label,
    ]),
    ...NOTES,
  ];
  return (
    <Dialog
      open={dialog === "help"}
      onOpenChange={(open) => session.setDialog(open ? "help" : undefined)}
    >
      <DialogPopup className="max-w-sm overflow-y-auto px-5 py-4">
        <DialogTitle className="mb-3 py-2">Keyboard shortcuts</DialogTitle>
        {rows.map(([keys, label]) => (
          <div key={label} className="flex items-center justify-between py-1.5">
            <span>{label}</span>
            <kbd>{keys}</kbd>
          </div>
        ))}
      </DialogPopup>
    </Dialog>
  );
}
