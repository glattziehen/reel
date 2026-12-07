import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { FrameContext, videoFrame, type FrameSource } from "./frame.ts";
import { checkCount, SOURCE, sourceOf, sourceOfElement, TimelineError } from "./timeline.ts";
import { transitionFrames, transitionStyle, type Transition } from "./transitions.ts";

type Elementish = ReactElement<Record<string, unknown>>;

export type ClipProps = {
  /** Length; may be omitted when a direct child `Clip` or `Sequence` gives it. */
  frames?: number;
  /** Frames into the enclosing clip, default 0; not inside a `Sequence`. */
  start?: number;
  /** Unique label; selects the clip with `--scene`. */
  name?: string;
  /** Inside a `Sequence`, not on its first clip. */
  enter?: Transition;
  style?: CSSProperties;
  className?: string;
  children?: ReactNode;
};

/** Where a `Sequence` placed one of its clips. */
type Slot = { start: number; frames: number; overlap: number; enter: Transition | undefined };

const SlotContext = createContext<Slot | null>(null);

/** The enclosing clip's first frame in the video's frames. */
const StartContext = createContext(0);

// `isolation` makes each clip a stacking context, so a positioned
// descendant with a z-index cannot paint over a later clip.
const BLOCK: CSSProperties = { position: "absolute", inset: 0, isolation: "isolate" };

/**
 * Shows its children on `frames` frames from `start` in the enclosing clip.
 * Stays mounted: outside its frames it is `display: none` and its children
 * keep reading the nearest frame it showed, so they do not render again.
 * It subscribes to its own frame, not its parent's: a seek that leaves an
 * inactive clip inactive does not render it.
 */
export function Clip(props: ClipProps) {
  const slot = useContext(SlotContext);
  const parentStart = useContext(StartContext);
  const parent = useContext(FrameContext);
  const source = sourceOf(props);
  if (slot === null && props.enter !== undefined) {
    throw new TimelineError(
      "enter only applies to a clip in a <Sequence>, which it enters over the clip before",
      "remove enter, or put the clip in a <Sequence> after another clip",
      source,
    );
  }
  if (slot !== null && props.start !== undefined) {
    throw new TimelineError(
      "a clip in a <Sequence> takes no start: the sequence places it",
      "remove start, or move the clip out of the <Sequence>",
      source,
    );
  }
  const start = slot?.start ?? props.start ?? 0;
  if (slot === null) checkCount(start, "<Clip> start", 0, source);
  // Deriving a length walks the children's elements: once per change of them, not per seek.
  const frames = useMemo(() => clipLength(props, source), [props.frames, props.children, source]);
  // Active: the local frame; inactive: -1 before the clip, -2 after it, so
  // the snapshot stays the same while the clip stays hidden.
  const state = useSyncExternalStore(videoFrame.subscribe, () => {
    const local = parent.get() - start;
    return local < 0 ? -1 : local >= frames ? -2 : local;
  });
  const active = state >= 0;
  const held = useMemo<FrameSource>(
    // Shown, the local frame as it is, fractions included (a render above the
    // video's fps samples the last frame's second half too); hidden, the
    // nearest whole frame it shows.
    () => ({
      get: () => {
        const local = parent.get() - start;
        return local < 0 ? 0 : local >= frames ? frames - 1 : local;
      },
    }),
    [parent, start, frames],
  );
  const first = parentStart + start;
  const style: CSSProperties = {
    ...BLOCK,
    ...props.style,
    ...(!active
      ? { display: "none" }
      : slot?.enter === undefined
        ? {}
        : transitionStyle(slot.enter, state, props.style?.opacity)),
  };
  return (
    <div
      data-reel-clip=""
      data-reel-name={props.name}
      data-reel-start={first}
      data-reel-frames={frames}
      data-reel-overlap={slot?.overlap ?? 0}
      data-reel-src={source}
      {...optOuts(props)}
      className={props.className}
      style={style}
    >
      <StartContext value={first}>
        <SlotContext value={null}>
          <FrameContext value={held}>{props.children}</FrameContext>
        </SlotContext>
      </StartContext>
    </div>
  );
}
Object.assign(Clip, { [SOURCE]: true });

/** The checks' opt-outs: on a clip they apply to everything in it, as on any element. */
const OPT_OUTS = ["data-allow-overflow", "data-allow-overlap", "data-hold"] as const;

function optOuts(props: ClipProps): Record<string, unknown> {
  const all = props as Record<string, unknown>;
  return Object.fromEntries(
    OPT_OUTS.filter((name) => name in all).map((name) => [name, all[name]]),
  );
}

/**
 * Plays its `Clip` children back to back; a clip's `enter` starts it that
 * many frames before the previous one ends.
 */
export function Sequence(props: { children?: ReactNode }) {
  const clips = useMemo(() => sequenceClips(props.children, sourceOf(props)), [props]);
  const slots = useMemo(() => place(clips), [clips]);
  return clips.map((clip, i) => (
    <SlotContext key={clip.key} value={slots[i]!}>
      {clip}
    </SlotContext>
  ));
}
Object.assign(Sequence, { [SOURCE]: true });

function sequenceClips(children: ReactNode, source: string | undefined): Elementish[] {
  // map hands each child over as written, before it clones it with its key:
  // a clone has lost the line the JSX runtime keeps beside a component's
  // element. One pass, so an iterator's children are read once.
  const clips = Children.map(children, (child) => {
    if (child === null || child === undefined || typeof child === "boolean") return null;
    if (isValidElement(child) && child.type === Clip) return child;
    throw new TimelineError(
      "every child of a <Sequence> must be a <Clip>",
      "wrap the content in a <Clip frames={…}>, or move it out of the <Sequence>",
      isValidElement(child) ? (sourceOfElement(child) ?? source) : source,
    );
  });
  return (clips ?? []) as Elementish[];
}

function place(clips: Elementish[]): Slot[] {
  let end = 0;
  let previous = 0;
  /** Frames of the clip before that its own transition does not cover. */
  let entered = 0;
  return clips.map((clip, i) => {
    const props = clip.props as ClipProps;
    const source = sourceOf(props);
    const frames = clipLength(props, source);
    // A default length fits itself to short clips: it leaves the clip
    // before at least one frame after that clip's own transition, and
    // stops a frame short of this one, so each shows whole at least once.
    // Fitting nothing, the clips cut.
    const enter =
      props.enter === undefined || props.enter.frames !== undefined || i === 0
        ? props.enter
        : fitted(props.enter, Math.min(transitionFrames(props.enter), entered - 1, frames - 1));
    const overlap = enter?.frames ?? 0;
    if (enter !== undefined) {
      if (i === 0) {
        throw new TimelineError(
          "the first clip of a <Sequence> has no clip before it to enter over",
          "remove enter from the first clip",
          source,
        );
      }
      checkCount(overlap, "a transition's frames", 1, source);
      if (overlap > frames || overlap > previous) {
        throw new TimelineError(
          `a ${overlap}-frame transition is longer than the clip it enters (${frames} frames) or the one before it (${previous} frames)`,
          `shorten the transition to at most ${Math.min(frames, previous)} frames`,
          source,
        );
      }
    }
    const start = end - overlap;
    end = start + frames;
    previous = frames;
    entered = frames - overlap;
    return { start, frames, overlap, enter };
  });
}

/** `transition` lasting `frames`; none when that is 0. */
function fitted(transition: Transition, frames: number): Transition | undefined {
  return frames > 0 ? { ...transition, frames } : undefined;
}

/** A clip's `frames`, or the end of its last direct child `Clip` or `Sequence`. */
function clipLength(props: ClipProps, source: string | undefined): number {
  if (props.frames !== undefined) {
    checkCount(props.frames, "<Clip> frames", 1, source);
    return props.frames;
  }
  const derived = childrenEnd(props.children);
  if (derived !== undefined && derived >= 1) return derived;
  if (derived === 0) {
    throw new TimelineError(
      "a <Clip> without frames takes its length from its <Sequence>, which has no clip yet",
      'add a <Clip name="…" frames={…}> to the <Sequence>, or give the clip frames={…}',
      source,
    );
  }
  throw new TimelineError(
    "a <Clip> without frames needs a direct child <Clip> or <Sequence> to take its length from",
    "give the clip frames={…}; a clip whose content is a component cannot derive its length",
    source,
  );
}

/**
 * Where the last direct child `Clip` or `Sequence` of `children` ends;
 * `undefined` when there is none. Only direct children count: a component's
 * output is not known before it renders.
 */
export function childrenEnd(children: ReactNode): number | undefined {
  let end: number | undefined;
  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) continue;
    const props = child.props as ClipProps;
    let length: number | undefined;
    if (child.type === Clip) {
      const source = sourceOf(props);
      if (props.start !== undefined) checkCount(props.start, "<Clip> start", 0, source);
      length = (props.start ?? 0) + clipLength(props, source);
    } else if (child.type === Sequence) {
      length = sequenceLength(props.children, sourceOf(props));
    }
    if (length !== undefined) end = Math.max(end ?? 0, length);
  }
  return end;
}

/** Frames from a sequence's first frame to its last clip's end. */
function sequenceLength(children: ReactNode, source: string | undefined): number {
  const last = place(sequenceClips(children, source)).at(-1);
  return last === undefined ? 0 : last.start + last.frames;
}
