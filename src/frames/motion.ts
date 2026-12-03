// `reel inspect --range`: how each element's box, opacity and text change
// over a run of frames, as text an agent reads instead of many images.
// The shapes and the reading rules are in the plan (Interfaces: `MotionDump`).

import { withPool } from "../browser/pool.ts";
import type { VideoInfo } from "../browser/session.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import { shift } from "../render/encode.ts";
import type { Rect } from "../runtime/probe.ts";
import { narrowed, rowsOf, type Narrow, type Row } from "./inspect.ts";
import { scopeOf, videoFrames } from "./pick.ts";

/** The plan's `MotionDump`. Frames count from the scope's first. */
export type MotionDump = {
  from: number;
  to: number;
  fps: number;
  /** Ordered by the first frame each shows on, then back to front on it. */
  elements: MotionElement[];
  findings: Finding[];
};

export type MotionElement = {
  /** `source`, with `#n` (from 1) when the line drew more than one element in the range. */
  key: string;
  clip?: string;
  source: string;
  tag: string;
  /** Runs of frames with the same rounded state; a frame it is not a row on is in none. */
  runs: MotionRun[];
};

export type MotionRun = { from: number; to: number; rect: Rect; opacity: number; text?: string };

/**
 * Frames one browser probes before a second pays for its boot: a frame
 * costs a few milliseconds in the page, a browser about half a second.
 */
const FRAMES_PER_WORKER = 120;
/** At most this many frames in one call to a page, which must finish within the capture timeout. */
const MAX_CHUNK = 300;

const PROPERTIES = ["x", "y", "w", "h", "opacity"] as const;
type Property = (typeof PROPERTIES)[number];

/** One element on one frame: the rounded values printed, the exact ones that tell motion from rest. */
type State = { shown: Values; exact: Values; text: string | undefined };
type Values = Record<Property, number>;

type Track = {
  source: string;
  nth: number;
  clip: string | undefined;
  tag: string;
  first: number;
  firstZ: number;
  states: (State | undefined)[];
};

/**
 * Probes frames `from` to `to` (local to the clip named `scene`, if given)
 * in up to `workers` browsers and follows each element across them. An
 * element is its JSX line and its place among that line's elements.
 */
export async function inspectRange(
  root: string,
  options: { from: number; to: number; scene?: string; workers: number } & Narrow,
): Promise<{ dump: MotionDump; text: string }> {
  const count = options.to - options.from + 1;
  let offset = 0;
  try {
    const framesOf = (info: VideoInfo) => {
      const scope = scopeOf(info, options.scene);
      const [first] = videoFrames(scope, [options.from, options.to], "--range");
      return { first: first!, end: first! + count };
    };
    const workers = Math.min(options.workers, Math.ceil(count / FRAMES_PER_WORKER));
    return await withPool(
      root,
      { workers, scale: 1, captures: (info) => [framesOf(info)] },
      async (pool) => {
        const { info } = pool;
        offset = scopeOf(info, options.scene).first;
        const { first } = framesOf(info);
        const frames = Array.from({ length: count }, (_, i) => first + i);
        // A call per worker: round trips to the page cost more than the walks.
        const chunk = Math.min(MAX_CHUNK, Math.ceil(count / pool.size));
        const chunks = Array.from({ length: Math.ceil(count / chunk) }, (_, i) =>
          frames.slice(i * chunk, (i + 1) * chunk),
        );
        const probed = (
          await pool.map(chunks, async (session, chunk, signal) =>
            (await session.probeRun(chunk, signal)).map((elements) =>
              narrowed(rowsOf(elements), options, info.clips),
            ),
          )
        ).flat();
        const elements = follow(probed, options.from);
        const dump: MotionDump = {
          from: options.from,
          to: options.to,
          fps: info.fps,
          elements: elements.map(({ element }) => element),
          findings: shift(pool.findings(), offset),
        };
        return { dump, text: formatMotion(dump, elements, info.fps) };
      },
    );
  } catch (error) {
    // With --scene, frame numbers are the clip's own.
    if (error instanceof FindingsError) throw new FindingsError(shift(error.findings, offset));
    throw error;
  }
}

/** Each element's states over the frames, `frames[i]` being frame `from + i`. */
function follow(frames: Row[][], from: number): Followed[] {
  const tracks = new Map<string, Track>();
  frames.forEach((rows, i) => {
    for (const { element: row, nth, exact } of rows) {
      const id = `${row.source}\0${nth}`;
      let track = tracks.get(id);
      if (track === undefined) {
        track = {
          source: row.source,
          nth,
          clip: row.clip,
          tag: row.tag,
          first: i,
          firstZ: row.z,
          states: Array.from({ length: frames.length }, () => undefined),
        };
        tracks.set(id, track);
      }
      track.states[i] = {
        shown: { ...row.rect, opacity: row.opacity },
        exact: { ...exact.rect, opacity: exact.opacity },
        text: row.text,
      };
    }
  });
  const sorted = [...tracks.values()].sort((a, b) => a.first - b.first || a.firstZ - b.firstZ);
  const perSource = new Map<string, number>();
  for (const track of sorted) perSource.set(track.source, (perSource.get(track.source) ?? 0) + 1);
  return sorted.map((track) => ({
    element: {
      key: perSource.get(track.source)! > 1 ? `${track.source}#${track.nth + 1}` : track.source,
      ...(track.clip === undefined ? {} : { clip: track.clip }),
      source: track.source,
      tag: track.tag,
      runs: runsOf(track.states, from),
    },
    nth: track.nth,
    states: track.states,
  }));
}

function runsOf(states: (State | undefined)[], from: number): MotionRun[] {
  const runs: MotionRun[] = [];
  states.forEach((state, i) => {
    if (state === undefined) return;
    const last = runs.at(-1);
    if (last !== undefined && last.to === from + i - 1 && sameShown(states[i - 1]!, state)) {
      last.to = from + i;
      return;
    }
    const { x, y, w, h, opacity } = state.shown;
    runs.push({
      from: from + i,
      to: from + i,
      rect: { x, y, w, h },
      opacity,
      ...(state.text === undefined ? {} : { text: state.text }),
    });
  });
  return runs;
}

function sameShown(a: State, b: State): boolean {
  return a.text === b.text && PROPERTIES.every((p) => a.shown[p] === b.shown[p]);
}

function sameExact(a: State, b: State): boolean {
  return a.text === b.text && PROPERTIES.every((p) => a.exact[p] === b.exact[p]);
}

/**
 * The text view: per element a heading, then a line with every value
 * where it shows (at the range's start, or where it appears), and one line
 * per move. A move is a run of frames that each differ from the one before
 * with no value turning back; it reads `y 80→46→40`, the values at its first,
 * middle and last frame. Frames between lines hold still. Consecutive
 * elements of one line that differ only in where they show share a block.
 */
function formatMotion(dump: MotionDump, elements: Followed[], fps: number): string {
  const { from, to } = dump;
  const span = from === to ? `f${from}` : `f${from}-${to}`;
  const moving = elements.filter(({ element }) => {
    const [run] = element.runs;
    return element.runs.length > 1 || run!.from !== from || run!.to !== to;
  }).length;
  const heading = `${span} · ${seconds(from, fps)}-${seconds(to, fps)}s · ${elements.length} ${
    elements.length === 1 ? "element" : "elements"
  }, ${moving} ${moving === 1 ? "changes" : "change"}`;
  const blocks: {
    members: Followed[];
    /** Each member's lines; they differ only in the values of lines with a `state`. */
    lines: Line[][];
    text: string | undefined;
    alike: string;
  }[] = [];
  for (const followed of elements) {
    const { element, states } = followed;
    const text = element.runs.find((run) => run.text !== undefined)?.text;
    const lines = linesOf(states, from, text);
    const alike = JSON.stringify([
      element.source,
      element.tag,
      element.clip,
      text,
      lines.map((line) => [line.frames, line.state === undefined ? line.what : placeless(line)]),
    ]);
    const last = blocks.at(-1);
    if (last?.alike === alike) {
      last.members.push(followed);
      last.lines.push(lines);
    } else {
      blocks.push({ members: [followed], lines: [lines], text, alike });
    }
  }
  const width = Math.max(
    0,
    ...blocks.flatMap(({ lines }) => lines[0]!.map(({ frames }) => frames.length)),
  );
  return [
    heading,
    ...blocks.flatMap(({ members, text, lines }) => {
      const { element } = members[0]!;
      const head = [
        members.length === 1
          ? `${element.key} ${element.tag}`
          : `${element.source}#${ordinals(members)} ${element.tag} ×${members.length}`,
        ...(element.clip === undefined ? [] : [element.clip]),
        ...(text === undefined ? [] : [JSON.stringify(text)]),
      ].join(" · ");
      return [
        head,
        ...lines[0]!.map((line, i) => {
          const what =
            line.state === undefined
              ? line.what
              : every(
                  lines.map((own) => own[i]!.state!),
                  text,
                );
          return `  ${line.frames.padEnd(width)}  ${what}`;
        }),
      ];
    }),
  ].join("\n");
}

type Followed = { element: MotionElement; nth: number; states: (State | undefined)[] };

/** A line of an element's block; `state` on a line with every value. */
type Line = { frames: string; what: string; state?: State };

function linesOf(states: (State | undefined)[], from: number, text: string | undefined): Line[] {
  const lines: Line[] = [];
  const label = (a: number, b: number) => (a === b ? `f${from + a}` : `f${from + a}-${from + b}`);
  const n = states.length;
  let i = 0;
  while (i < n) {
    const state = states[i];
    if (state === undefined) {
      if (i > 0) lines.push({ frames: label(i, i), what: "gone" });
      while (i < n && states[i] === undefined) i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && states[j + 1] !== undefined && sameExact(states[j + 1]!, state)) j++;
    lines.push({ frames: label(i, j), what: every([state], text), state });
    i = j;
    while (i + 1 < n && states[i + 1] !== undefined) {
      if (sameExact(states[i + 1]!, states[i]!)) {
        i++;
        continue;
      }
      const end = moveEnd(states, i);
      const what = move(states, i, end);
      // Motion under half a pixel or a hundredth of opacity prints nothing.
      if (what !== "") lines.push({ frames: label(i, end), what });
      i = end;
    }
    i++;
  }
  return lines;
}

/** A line with every value, without where it shows: what elements sharing a block agree on. */
function placeless(line: Line): string {
  const { x: _, y: __, ...rest } = line.state!.shown;
  return JSON.stringify([rest, line.state!.text]);
}

/** `1-6`, or `1,3,5` where some are missing: each member's place among its line's elements, from 1. */
function ordinals(members: Followed[]): string {
  const nths = members.map(({ nth }) => nth + 1);
  const consecutive = nths.every((nth, i) => i === 0 || nth === nths[i - 1]! + 1);
  return consecutive ? `${nths[0]}-${nths.at(-1)}` : nths.join(",");
}

/** The last frame of the move that starts at `i`: every frame differs from the one before, and no value turns back. */
function moveEnd(states: (State | undefined)[], i: number): number {
  const direction: Partial<Record<Property, number>> = {};
  let end = i;
  for (let k = i + 1; k < states.length; k++) {
    const a = states[k - 1]!;
    const b = states[k];
    if (b === undefined || sameExact(a, b)) break;
    const signs = PROPERTIES.map((p) => [p, Math.sign(b.exact[p] - a.exact[p])] as const);
    if (signs.some(([p, sign]) => sign !== 0 && (direction[p] ?? sign) !== sign)) break;
    for (const [p, sign] of signs) if (sign !== 0) direction[p] = sign;
    end = k;
  }
  return end;
}

function move(states: (State | undefined)[], a: number, b: number): string {
  const start = states[a]!;
  const end = states[b]!;
  const middle = states[Math.round((a + b) / 2)]!;
  const parts: string[] = [];
  for (const p of PROPERTIES) {
    if (start.shown[p] === end.shown[p]) continue;
    const values = b - a >= 2 ? [start, middle, end] : [start, end];
    parts.push(`${p} ${values.map((state) => state.shown[p]).join("→")}`);
  }
  if (start.text !== end.text) {
    parts.push(`text ${JSON.stringify(start.text ?? "")}→${JSON.stringify(end.text ?? "")}`);
  }
  return parts.join("  ");
}

/**
 * Every value of `states`, one per element of a block: a value they differ
 * in reads `min…max`. Their text only where it differs from the heading's.
 */
function every(states: State[], text: string | undefined): string {
  const values = PROPERTIES.map((p) => {
    const all = states.map((state) => state.shown[p]);
    const low = Math.min(...all);
    const high = Math.max(...all);
    return `${p} ${low === high ? low : `${low}…${high}`}`;
  }).join(" ");
  const own = states[0]!.text;
  return own === text ? values : `${values} text ${JSON.stringify(own ?? "")}`;
}

function seconds(frame: number, fps: number): string {
  return (frame / fps).toFixed(2);
}
