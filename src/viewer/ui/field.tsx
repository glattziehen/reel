import { Info } from "lucide-react";
import { cloneElement, useId, type ReactElement } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./coss/tooltip.tsx";

// Native selects and inputs, styled as COSS UI's: a native one keeps the
// browser's own keyboard handling and its value readable while hidden.
export const selectClass =
  "h-8 w-full cursor-pointer rounded-lg border border-input bg-popover px-2 text-sm shadow-xs/5 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-64 dark:bg-input/32";

export const inputClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-popover px-2 text-sm shadow-xs/5 outline-none placeholder:text-muted-foreground/72 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64 dark:bg-input/32";

/**
 * A control under its label, and, with `help`, an info icon that explains
 * the option on hover or keyboard focus.
 */
export function Field({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: ReactElement<{ id?: string }>;
}) {
  const id = useId();
  const helpId = useId();
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
        {help !== undefined && (
          <Tooltip>
            <TooltipTrigger
              delay={150}
              render={
                <button
                  type="button"
                  aria-label={`About ${label}`}
                  aria-describedby={helpId}
                  className="info cursor-help rounded-full text-muted-foreground/72 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            >
              <Info aria-hidden className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup className="max-w-64">{help}</TooltipPopup>
            {/* Always there, unlike the tooltip, so a screen reader reads it with the icon. */}
            <span id={helpId} className="sr-only">
              {help}
            </span>
          </Tooltip>
        )}
      </div>
      {cloneElement(children, { id })}
    </div>
  );
}
