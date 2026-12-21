import { Copy, Film, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ageLabel, isRecent, newestId, untilChange } from "../age.ts";
import type { Comment } from "../comments.ts";
import type { Session } from "../session.ts";
import { useStore } from "../store.ts";
import { Button } from "./coss/button.tsx";
import { cn } from "./coss/cn.ts";

const ARMED_MS = 3000;

/** The comments in frame order, each with its note editable in place. */
export function CommentList({ session, hidden }: { session: Session; hidden: boolean }) {
  const { comments, focus } = useStore(session.view);
  const list = useRef<HTMLOListElement>(null);
  const newest = newestId(comments);
  const [now, setNow] = useState(Date.now);
  // One timer, for the next age label to change: every ten seconds while a
  // comment is under a minute old, then once a minute, an hour, a day.
  useEffect(() => {
    const created = comments.flatMap((comment) => comment.created ?? []);
    if (created.length === 0) return;
    const start = Date.now();
    const wait = Math.min(...created.map((time) => untilChange(time, start)));
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [comments, now]);
  // N, P and a click on a mark bring a comment into view; layout, so the focus has moved once the key is handled.
  useLayoutEffect(() => {
    if (focus === undefined) return;
    const card = list.current!.querySelector(`[data-comment="${focus.id}"]`);
    // The whole card, note included, where it fits; a card taller than the
    // list then scrolls again as far as the part that takes the focus.
    card?.scrollIntoView({ block: "nearest" });
    card?.querySelector<HTMLElement>(focus.part === "jump" ? ".comment-jump" : "textarea")?.focus();
  }, [focus]);
  return (
    <section className="comments flex min-h-0 flex-1 flex-col" hidden={hidden}>
      <ol ref={list} className="comment-list flex-1 overflow-auto">
        {comments.length === 0 && (
          <li className="px-4 py-6 text-muted-foreground">Pause and click to comment</li>
        )}
        {comments.map((comment) => (
          <CommentCard
            key={comment.id}
            session={session}
            comment={comment}
            now={now}
            newest={comment.id === newest}
          />
        ))}
      </ol>
      {comments.length > 0 && (
        <div className="comments-actions flex items-center justify-between border-t px-4 py-2">
          <Button
            variant="ghost"
            size="xs"
            className="comments-copy -ms-[7px]"
            title="Copy all comments"
            onClick={session.actions.copyAll.run}
          >
            <Copy aria-hidden />
            Copy all
          </Button>
          <ArmedButton
            label="Clear all"
            armedLabel={`Clear ${comments.length}?`}
            disarm={comments}
            act={() => void session.clearComments()}
            className="-me-[7px]"
          />
        </div>
      )}
    </section>
  );
}

function CommentCard({
  session,
  comment,
  now,
  newest,
}: {
  session: Session;
  comment: Comment;
  now: number;
  /** The comment made last, which stands out among the rest. */
  newest: boolean;
}) {
  const { created } = comment;
  const note = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(comment.note);
  // Focused by a key or a mark, the note takes the caret at its end, ready to add to.
  useLayoutEffect(() => {
    const { length } = note.current!.value;
    note.current!.setSelectionRange(length, length);
  }, []);
  // The server's copy may lag the keys typed since; edits from another tab are held back while focused.
  useEffect(() => {
    if (note.current !== document.activeElement) setValue(comment.note);
  }, [comment.note]);
  return (
    <li
      className="comment-card border-b px-4 pt-2.5 pb-4 focus-within:bg-primary/6"
      data-comment={comment.id}
      onFocus={() => session.focused(comment)}
    >
      {/* One size for the row; Copy and Delete keep their text, not their boxes, on the note's edge. */}
      <div className="mb-1.5 flex items-center gap-3 text-xs">
        <button
          type="button"
          className="comment-jump group inline-flex min-w-0 cursor-pointer items-center gap-2 rounded text-left text-primary tabular-nums"
          title="Show this frame"
          onClick={() => session.jump(comment)}
        >
          <span
            className="inline-flex items-center gap-1 font-medium"
            title={`Frame ${comment.frame}`}
          >
            <Film aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="sr-only">Frame </span>
            <span className="group-hover:underline">{comment.frame}</span>
          </span>
          {comment.clip && (
            <span
              className="truncate text-muted-foreground"
              title={`${comment.clip.name}, frame ${comment.clip.frame}`}
            >
              {comment.clip.name}
            </span>
          )}
        </button>
        {created !== undefined && (
          <span
            className={cn(
              "comment-age inline-flex shrink-0 items-center gap-1 text-muted-foreground",
              isRecent(created, now) && "text-foreground",
              newest &&
                "newest font-semibold text-primary before:size-1.5 before:rounded-full before:bg-primary before:content-['']",
            )}
            title={new Date(created).toLocaleString()}
          >
            {ageLabel(created, now)}
          </span>
        )}
        <span className="-me-[7px] ms-auto flex shrink-0">
          <Button
            variant="ghost"
            size="xs"
            className="comment-copy text-muted-foreground"
            aria-label={`Copy comment ${comment.id}`}
            onClick={() => void session.copyComment({ ...comment, note: value })}
          >
            <Copy aria-hidden />
            Copy
          </Button>
          <ArmedButton
            className="comment-delete"
            aria-label={`Delete comment ${comment.id}`}
            label="Delete"
            armedLabel="Delete?"
            act={() => void session.deleteComment(comment.id)}
          />
        </span>
      </div>
      {comment.quote !== undefined && <Quote text={comment.quote} />}
      <textarea
        ref={note}
        className="comment-note block w-full resize-none overflow-auto rounded-lg border border-input bg-muted px-2.5 py-1.5 text-sm/normal [field-sizing:content] focus:border-primary focus:bg-background focus:outline-none"
        rows={1}
        aria-label={`Comment ${comment.id}`}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          session.setNote(comment.id, event.target.value);
        }}
        onBlur={() => {
          if (!session.typing(comment.id)) setValue(comment.note);
        }}
      />
    </li>
  );
}

export function Quote({ text }: { text: string }) {
  return (
    <blockquote className="comment-quote mb-2 line-clamp-3 border-l-2 border-primary pl-2.5 text-muted-foreground">
      {text}
    </blockquote>
  );
}

/**
 * Delete and Clear all: the first click arms the button for a few seconds
 * while a bar drains; a second click acts. A change of `disarm` disarms it.
 */
function ArmedButton({
  label,
  armedLabel,
  act,
  disarm,
  className,
  "aria-label": ariaLabel,
}: {
  label: string;
  armedLabel: string;
  act: () => void;
  disarm?: unknown;
  className?: string;
  "aria-label"?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => setArmed(false), [disarm]);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-label={ariaLabel}
      className={cn(
        "overflow-hidden text-muted-foreground hover:bg-destructive/8 hover:text-destructive-foreground",
        armed && "bg-destructive/8 text-destructive-foreground",
        className,
      )}
      onClick={() => {
        setArmed(!armed);
        if (armed) act();
      }}
    >
      {armed && (
        <span
          className="absolute inset-0 origin-left bg-destructive/16 animate-[drain_var(--armed-ms)_linear_forwards]"
          style={{ "--armed-ms": `${ARMED_MS}ms` } as CSSProperties}
        />
      )}
      <Trash2 aria-hidden className="relative" />
      <span className="relative">{armed ? armedLabel : label}</span>
    </Button>
  );
}
