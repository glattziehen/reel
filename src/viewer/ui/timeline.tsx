import { useRef, useState, type PointerEvent } from "react";
import type { Session } from "../session.ts";
import { useStore } from "../store.ts";
import { cn } from "./coss/cn.ts";

const MARK = {
  error: "bg-destructive",
  note: "bg-warning",
  comment: "bg-primary",
};

/** Where `frame` falls along the timeline, as a CSS percentage. */
const share = (frame: number, frames: number) => `${(frame / frames) * 100}%`;

/**
 * The timeline under the stage: a ruler with the playhead, finding and
 * comment marks and ready drafts, and one block per named clip, a row per
 * nesting depth. Dragging anywhere on it scrubs; the playhead's knob shows where to grab.
 */
export function Timeline({ session }: { session: Session }) {
  const { frames: length, clips, findings, comments } = useStore(session.view);
  const frames = Math.max(1, length);
  const element = useRef<HTMLDivElement>(null);
  const marks = [
    ...findings.flatMap(({ at, finding }) =>
      at === undefined ? [] : [{ first: at[0], last: at[1], kind: finding.severity }],
    ),
    ...comments.map(({ frame }) => ({ first: frame, last: frame, kind: "comment" as const })),
  ];
  const [scrubbing, setScrubbing] = useState(false);
  const left = (frame: number) => share(frame, frames);
  const at = (event: PointerEvent) => {
    const box = element.current!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    return Math.min(frames - 1, Math.floor(ratio * frames));
  };
  const rows: (typeof clips)[] = [];
  for (const clip of clips) (rows[clip.depth] ??= []).push(clip);
  return (
    <div
      ref={element}
      data-scrubbing={scrubbing || undefined}
      className="timeline group relative cursor-col-resize touch-none select-none data-scrubbing:cursor-grabbing data-scrubbing:*:cursor-grabbing"
      onPointerDown={(event) => {
        element.current!.setPointerCapture(event.pointerId);
        setScrubbing(true);
        session.seek(at(event));
      }}
      onLostPointerCapture={() => setScrubbing(false)}
      onPointerMove={(event) => {
        if (element.current!.hasPointerCapture(event.pointerId)) session.seek(at(event));
      }}
    >
      <div className="relative mb-1 h-3.5 overflow-hidden rounded-sm border bg-muted">
        <Chunks session={session} frames={frames} />
        {marks.map((mark, index) => (
          <div
            key={index}
            className={cn("absolute inset-y-px rounded-xs", MARK[mark.kind])}
            style={{
              left: left(mark.first),
              width: `max(2px, ${left(mark.last + 1 - mark.first)})`,
            }}
          />
        ))}
      </div>
      {/* `map` skips the depths no named clip has. */}
      {rows.map((row, depth) => (
        <div key={depth} className="timeline-row relative mt-1 h-6">
          {row.map(({ clip, first, end }) => (
            <div
              key={clip.id}
              data-clip={clip.name}
              className="timeline-block absolute inset-y-0 truncate rounded-sm border border-primary/40 bg-primary/12 px-1.5 text-xs/[22px]"
              style={{ left: left(first), width: left(end - first) }}
              title={`${clip.name}  f${first}–f${end - 1}`}
            >
              {clip.name}
            </div>
          ))}
        </div>
      ))}
      <Playhead session={session} frames={frames} />
    </div>
  );
}

/** A line with a knob on the ruler; a wider box than the line, so it is easy to grab. Moves every played frame. */
function Playhead({ session, frames }: { session: Session; frames: number }) {
  const { position } = useStore(session.clock);
  return (
    <div
      className="absolute inset-y-0 -ml-2 w-4 cursor-grab bg-[linear-gradient(var(--primary),var(--primary))] bg-center bg-no-repeat [background-size:2px_100%] before:absolute before:top-0 before:left-0 before:size-4 before:rounded-full before:border-2 before:border-background before:bg-primary before:shadow-[0_1px_3px_rgb(0_0_0/35%)] before:transition-transform before:duration-75 before:content-[''] hover:before:scale-120 group-data-scrubbing:before:scale-120"
      style={{ left: share(position, frames) }}
    />
  );
}

/** Background drafts, as a player shows what it has buffered: a faint fill where a draft is ready. */
function Chunks({ session, frames }: { session: Session; frames: number }) {
  const { states } = useStore(session.chunks);
  const left = (frame: number) => share(frame, frames);
  return states.map(({ first, end, state }) => (
    <div
      key={first}
      data-state={state}
      className={cn(
        `timeline-chunk ${state} absolute inset-y-0`,
        state === "ready" && "bg-muted-foreground/20",
      )}
      style={{ left: left(first), width: left(end - first) }}
      title={`f${first}–f${end - 1}: draft ${state}`}
    />
  ));
}
