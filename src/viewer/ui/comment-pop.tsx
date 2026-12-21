import { X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { Annotator, CommentBoxView } from "../annotate.ts";
import type { Box } from "../stage.ts";
import { useStore } from "../store.ts";
import { Button } from "./coss/button.tsx";
import { cn } from "./coss/cn.ts";
import { Quote } from "./comment-list.tsx";

const MARGIN = 8;

/** The comment box on the element clicked: its breadcrumb, quote and note. */
export function CommentPop({ annotator }: { annotator: Annotator }) {
  const { box } = useStore(annotator.view);
  return box === undefined ? null : <Pop annotator={annotator} box={box} />;
}

function Pop({ annotator, box }: { annotator: Annotator; box: CommentBoxView }) {
  const pop = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const { style, offsetWidth, offsetHeight } = pop.current!;
    const { left, top } = place(box.at, offsetWidth, offsetHeight);
    style.left = `${left}px`;
    style.top = `${top}px`;
  }, [box.at]);
  useLayoutEffect(() => input.current!.focus(), [box.focus]);
  return (
    <div
      ref={pop}
      className="comment-pop fixed z-10 w-[min(380px,calc(100vw-16px))] rounded-lg border bg-popover p-2.5 text-popover-foreground shadow-lg/10 transition-opacity starting:opacity-0"
    >
      <div className="mb-2 flex flex-wrap items-center gap-0.5">
        {box.crumbs.map((crumb, index) => (
          <button
            type="button"
            key={index}
            title={crumb.title}
            className={cn(
              // The separator leads each crumb after the first, so none ends a line.
              "comment-crumb max-w-[150px] cursor-pointer truncate rounded-md bg-muted px-1.5 text-xs/5 font-medium text-muted-foreground not-first:before:mr-1 not-first:before:content-['›'] hover:text-foreground",
              index === box.current && "current bg-primary/10 text-primary hover:text-primary",
            )}
            onClick={() => annotator.retarget(index)}
          >
            {crumb.label}
          </button>
        ))}
      </div>
      {box.quote !== undefined && <Quote text={box.quote} />}
      <textarea
        ref={input}
        className="comment-input block min-h-[72px] w-full resize-y rounded-lg border border-input bg-muted px-2.5 py-1.5 focus:border-primary focus:bg-background focus:outline-none"
        placeholder="Add a comment"
        rows={3}
        value={box.note}
        readOnly={box.saving}
        onChange={(event) => annotator.setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void annotator.submit();
        }}
      />
      <div className="mt-2 flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close and keep draft"
          title="Close and keep draft"
          className="text-muted-foreground"
          onClick={() => annotator.close()}
        >
          <X aria-hidden />
        </Button>
        <span className="flex-1" />
        <Button variant="outline" onClick={() => annotator.cancel()}>
          Cancel
        </Button>
        <Button
          className="comment-add"
          disabled={box.saving}
          onClick={() => void annotator.submit()}
        >
          Comment
        </Button>
      </div>
    </div>
  );
}

/** Below the element, or above it when the box would run off the bottom; always on screen. */
function place(at: Box, width: number, height: number): { left: number; top: number } {
  const left = Math.min(Math.max(at.x, MARGIN), innerWidth - width - MARGIN);
  const below = Math.min(at.y + at.h, innerHeight) + MARGIN;
  const top =
    below + height > innerHeight - MARGIN
      ? Math.max(MARGIN, Math.max(at.y, 0) - height - MARGIN)
      : below;
  return { left, top: Math.min(top, innerHeight - height - MARGIN) };
}
