import { Suspense, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { childrenEnd } from "./clip.tsx";
import { FrameContext, ReelContext, type ReelInfo } from "./frame.ts";
import { checkCount, SOURCE, sourceOf, TimelineError } from "./timeline.ts";

export type ReelProps = {
  width: number;
  height: number;
  fps: number;
  /** Length; default the end of the last direct child `Clip` or `Sequence`. */
  frames?: number;
  children?: ReactNode;
};

/**
 * What the page runtime drives: the frame every `<Reel>` reads, and whether
 * its Suspense boundary shows its fallback. One video per page.
 */
export const stage = {
  frame: 0,
  /** The mounted `<Reel>`'s settings; `undefined` until one has rendered. */
  info: undefined as ReelInfo | undefined,
  /** Fallbacks of the video's Suspense boundary on screen: 0 when nothing is suspended. */
  pending: 0,
  listeners: new Set<() => void>(),
  idle: [] as (() => void)[],
  /** Sets the frame; React renders it when the caller flushes. */
  setFrame(frame: number): void {
    if (frame === stage.frame) return;
    stage.frame = frame;
    for (const listener of stage.listeners) listener();
  },
  /** Resolves once no fallback of the video's boundary is on screen. */
  ready(): Promise<void> {
    return stage.pending === 0 ? Promise.resolve() : new Promise((done) => stage.idle.push(done));
  },
};

const subscribe = (listener: () => void) => {
  stage.listeners.add(listener);
  return () => stage.listeners.delete(listener);
};
const currentFrame = () => stage.frame;

/** The video: its size, frame rate and length, and the stage its clips fill. */
export function Reel(props: ReelProps) {
  const source = sourceOf(props);
  checkCount(props.width, "<Reel> width", 1, source);
  checkCount(props.height, "<Reel> height", 1, source);
  checkCount(props.fps, "<Reel> fps", 1, source);
  if (props.frames !== undefined) checkCount(props.frames, "<Reel> frames", 1, source);
  const frames = props.frames ?? childrenEnd(props.children);
  if (frames === undefined || frames < 1) {
    throw new TimelineError(
      "<Reel> without frames needs a direct child <Clip> or <Sequence> to take its length from",
      "give <Reel> frames={…}, or put the video's clips directly inside it",
      source,
    );
  }
  const frame = useSyncExternalStore(subscribe, currentFrame);
  const { width, height, fps } = props;
  const info = useMemo(() => ({ width, height, fps, frames }), [width, height, fps, frames]);
  useLayoutEffect(() => {
    stage.info = info;
  }, [info]);
  return (
    <div
      data-reel-stage=""
      data-reel-frames={frames}
      data-reel-src={source}
      style={{ position: "relative", width, height, overflow: "hidden" }}
    >
      <ReelContext value={info}>
        <FrameContext value={frame}>
          <Suspense fallback={<Pending />}>{props.children}</Suspense>
        </FrameContext>
      </ReelContext>
    </div>
  );
}
Object.assign(Reel, { [SOURCE]: true });

/** On screen while something in the video is suspended. */
function Pending() {
  useLayoutEffect(() => {
    stage.pending++;
    return () => {
      stage.pending--;
      if (stage.pending > 0) return;
      for (const done of stage.idle.splice(0)) done();
    };
  }, []);
  return null;
}
