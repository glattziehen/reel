import { Film, Keyboard, MessageSquarePlus, MousePointer2 } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { Session } from "../session.ts";
import { titleOf } from "../shortcuts.ts";
import { useStore } from "../store.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./coss/button.tsx";
import { cn } from "./coss/cn.ts";
import { ExportDialog } from "./export-dialog.tsx";
import { selectClass } from "./field.tsx";

/** The wordmark, the video picked, the connection, and the comment tools. */
export function Header({ session }: { session: Session }) {
  const { disconnected } = useStore(session.view);
  const { multi, picks } = useStore(session.annotator.view);
  const icon = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => setFavicon(icon.current!), []);
  return (
    <header className="flex flex-wrap items-center gap-2 border-b bg-background px-4 py-2">
      <span className="inline-flex items-center gap-1.5 text-xl font-bold tracking-[-0.055em]">
        <Film ref={icon} aria-hidden className="size-5" />
        reel
      </span>
      {session.videos.length > 1 && (
        // Each video loads in a page of its own: its frames, findings and comments are its own.
        <select
          className={cn(selectClass, "video-picker w-auto max-w-[32vw]")}
          title="The video shown; reel commands name it with --video"
          defaultValue={session.video}
          onChange={(event) => {
            location.search = `?video=${encodeURIComponent(event.target.value)}`;
          }}
        >
          {session.videos.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
      {/* Only a lost connection shows: saves and comments wait until the server is back. */}
      {disconnected && (
        <span className="status inline-flex items-center gap-1.5 text-xs text-muted-foreground before:size-1.5 before:rounded-full before:bg-muted-foreground before:content-['']">
          reel preview stopped
        </span>
      )}
      <span className="flex-1" />
      <ExportDialog session={session} />
      <ActionButton action={session.actions.help} icon={Keyboard} />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Select multiple targets"
        title="Select multiple targets"
        aria-pressed={multi}
        onClick={() => session.annotator.toggleMulti()}
        className="text-muted-foreground hover:text-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
      >
        <MousePointer2 aria-hidden />
      </Button>
      <Button
        className="frame-comment"
        title={titleOf(session.actions.comment)}
        onClick={session.actions.comment.run}
      >
        <MessageSquarePlus aria-hidden />
        {picks > 0 ? "Comment on selection" : "Comment on frame"}
      </Button>
    </header>
  );
}

/** The tab shows the wordmark's icon, with its own colours for light and dark tabs: a favicon ignores the page's CSS. */
function setFavicon(icon: SVGSVGElement): void {
  const svg = icon.cloneNode(true) as SVGSVGElement;
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const colours = document.createElementNS("http://www.w3.org/2000/svg", "style");
  colours.textContent = "svg{color:#1c1c1a}@media(prefers-color-scheme:dark){svg{color:#e8e7e2}}";
  svg.prepend(colours);
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = `data:image/svg+xml,${encodeURIComponent(svg.outerHTML)}`;
  document.head.append(link);
}
