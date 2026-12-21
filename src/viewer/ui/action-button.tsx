import type { LucideIcon } from "lucide-react";
import { titleOf, type Action } from "../shortcuts.ts";
import { Button } from "./coss/button.tsx";
import { cn } from "./coss/cn.ts";

/** An icon button that runs a shortcut's action, named by it, its keys in the tooltip. */
export function ActionButton({
  action,
  icon: Icon,
  className,
}: {
  action: Action;
  icon: LucideIcon;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={action.label}
      title={titleOf(action)}
      disabled={action.enabled?.() === false}
      onClick={action.run}
      className={cn("text-muted-foreground hover:bg-accent hover:text-primary", className)}
    >
      <Icon aria-hidden />
    </Button>
  );
}
