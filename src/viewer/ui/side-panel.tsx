import { ChevronDown, ChevronUp } from "lucide-react";
import type { Session, Tab } from "../session.ts";
import { useStore } from "../store.ts";
import { ActionButton } from "./action-button.tsx";
import { cn } from "./coss/cn.ts";
import { CommentList } from "./comment-list.tsx";
import { FindingsPanel } from "./findings-panel.tsx";

/** Comments and findings, one tab at a time; comments first. */
export function SidePanel({ session }: { session: Session }) {
  const { tab, comments, findings } = useStore(session.view);
  const tabButton = (name: Tab, label: string, count: number) => (
    <button
      type="button"
      className={cn(
        `side-tab ${name}-tab -mb-px flex h-12 cursor-pointer items-center gap-1.5 border-b-2 border-transparent font-semibold text-muted-foreground tabular-nums hover:text-foreground`,
        tab === name && "current border-primary text-foreground",
      )}
      onClick={() => session.setTab(name)}
    >
      {label} <span className="font-medium text-muted-foreground">{count}</span>
    </button>
  );
  return (
    <aside className="side flex min-h-0 flex-col border-l bg-background max-[860px]:border-t max-[860px]:border-l-0">
      <div className="flex items-center gap-5 border-b px-4">
        {tabButton("comments", "Comments", comments.length)}
        {tabButton("findings", "Findings", findings.length)}
        <span className="flex-1" />
        {/* Ghost buttons sit their icons, not their boxes, on the inset. */}
        <div className="-me-2 flex">
          <ActionButton action={session.actions.previousComment} icon={ChevronUp} />
          <ActionButton action={session.actions.nextComment} icon={ChevronDown} />
        </div>
      </div>
      <CommentList session={session} hidden={tab !== "comments"} />
      <FindingsPanel session={session} hidden={tab !== "findings"} />
    </aside>
  );
}
