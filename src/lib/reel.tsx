import { Suspense, useLayoutEffect, useMemo, type ReactNode } from "react";
import { childrenEnd } from "./clip.tsx";
import { ReelContext, type ReelInfo } from "./frame.ts";
import { motionScale } from "./motion.ts";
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
 * What the page runtime reads: the mounted video's settings, and whether a
 * Suspense boundary of the video shows its fallback. One video per page.
 */
export const stage = {
  /** The mounted `<Reel>`'s settings; `undefined` until one has rendered. */
  info: undefined as ReelInfo | undefined,
  /** Fallbacks of the video's Suspense boundary on screen: 0 when nothing is suspended. */
  pending: 0,
  idle: [] as (() => void)[],
  /** Resolves once no fallback of the video's boundaries is on screen. */
  async ready(): Promise<void> {
    while (stage.pending > 0) await new Promise<void>((done) => stage.idle.push(done));
  },
};

/** The video: its size, frame rate and length, and the stage its clips fill. */
export function Reel(props: ReelProps) {
  const source = sourceOf(props);
  checkCount(props.width, "<Reel> width", 1, source);
  checkCount(props.height, "<Reel> height", 1, source);
  checkCount(props.fps, "<Reel> fps", 1, source);
  if (props.frames !== undefined) checkCount(props.frames, "<Reel> frames", 1, source);
  // Before the children render and before lengths are derived: default
  // transition lengths and `appear` read them.
  motionScale.fps = props.fps;
  motionScale.short = Math.min(props.width, props.height);
  const frames = props.frames ?? childrenEnd(props.children);
  // Only a <Sequence> without clips ends at 0, as the one `reel init --bare` writes.
  if (frames === 0) {
    throw new TimelineError(
      "the video has no clip yet: its <Sequence> is empty",
      'add the first scene inside the <Sequence>: <Clip name="…" frames={…}>',
      source,
    );
  }
  if (frames === undefined) {
    throw new TimelineError(
      "<Reel> without frames needs a direct child <Clip> or <Sequence> to take its length from",
      "give <Reel> frames={…}, or put the video's clips directly inside it",
      source,
    );
  }
  const { width, height, fps } = props;
  const info = useMemo(() => ({ width, height, fps, frames }), [width, height, fps, frames]);
  useLayoutEffect(() => {
    stage.info = info;
  }, [info]);
  return (
    <div
      data-reel-stage=""
      data-reel-src={source}
      style={{ position: "relative", width, height, overflow: "hidden" }}
    >
      <ReelContext value={info}>
        <Suspense fallback={<Pending />}>{props.children}</Suspense>
      </ReelContext>
    </div>
  );
}
Object.assign(Reel, { [SOURCE]: true });

/** On screen while something in the video is suspended; the runtime also wraps the video in one. */
export function Pending() {
  useLayoutEffect(() => {
    stage.pending++;
    return () => {
      stage.pending--;
      // One commit can remove the outer fallback and mount an inner one;
      // their cleanup runs first. Waiters look again once it is done.
      queueMicrotask(() => {
        if (stage.pending === 0) for (const done of stage.idle.splice(0)) done();
      });
    };
  }, []);
  return null;
}
