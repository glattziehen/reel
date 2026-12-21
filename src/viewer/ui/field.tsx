import type { ReactNode } from "react";

// Native selects and inputs, styled as COSS UI's: a native one keeps the
// browser's own keyboard handling and its value readable while hidden.
export const selectClass =
  "h-8 w-full cursor-pointer rounded-lg border border-input bg-popover px-2 text-sm shadow-xs/5 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-64 dark:bg-input/32";

export const inputClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-popover px-2 text-sm shadow-xs/5 outline-none placeholder:text-muted-foreground/72 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64 dark:bg-input/32";

/** A control under its label. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
