// `reel inspect --range`: how each element's box, opacity and text change
// over a run of frames, as text an agent reads instead of many images.
// The shapes and the reading rules are in the plan (Interfaces: `MotionDump`).

import { withPool } from "../browser/pool.ts";
import type { VideoInfo } from "../browser/session.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import { shift } from "../render/encode.ts";
import type { Rect } from "../runtime/probe.ts";
import { rowFilter, rowsOf, type Narrow, type Row } from "./inspect.ts";
import { scopeOf, videoFrames } from "./pick.ts";

/** The plan's `MotionDump`. Frames count from the scope's first. */
export type MotionDump = {
  from: number;
  to: number;
  fps: number;
  /** One per DOM node, ordered by the first frame each shows on, then back to front on it. */
  elements: MotionElement[];
  findings: Finding[];
};

export type MotionElement = {
  /**
   * `source`, with `#n` when the line drew more than one element in the
   * range: the element's place among that line's elements, from 1, on the
   * first frame it shows; `#2b` for a later element first seen in that place.
   */
  key: string;
  clip?: string;
  source: string;
  tag: string;
  /** Runs of frames with the same rounded state; a frame it is not a row on is in none. */
  runs: MotionRun[];
};

export type MotionRun = { from: number; to: number; rect: Rect; opacity: number; text?: string };

/** Frames in one call to the page, which must finish within the capture timeout. */
const MAX_CHUNK = 300;
/** A move lists a text's every value up to this many; beyond, its first and last and the count. */
const MAX_TEXTS = 4;

const PROPERTIES = ["x", "y", "w", "h", "opacity"] as const;
type Property = (typeof PROPERTIES)[number];

/** One element on one frame: the rounded values printed, the exact ones that tell motion from rest. */
type State = { shown: Values; exact: Values; text: string | undefined };
type Values = Record<Property, number>;

type Followed = {
  element: MotionElement;
  /** What follows `#` in the key, if anything. */
  place: string | undefined;
  states: (State | undefined)[];
};

/** A line of an element's block: every value where it shows (`state`), or a move or `gone` (`what`). */
type Line = { frames: string; state: State } | { frames: string; what: string };

/**
 * Probes frames `from` to `to` (local to the clip named `scene`, if given)
 * in one browser and follows each element, by its DOM node, across them.
 */
export async function inspectRange(
  root: string,
  options: { from: number; to: number; scene?: string } & Narrow,
): Promise<{ dump: MotionDump; text: string }> {
  const count = options.to - options.from + 1;
  let offset = 0;
  try {
    const framesOf = (info: VideoInfo) => {
      const scope = scopeOf(info, options.scene);
      const [first] = videoFrames(scope, [options.from, options.to], "--range");
      return { first: first!, end: first! + count };
    };
    // One browser: a node's identity holds within its page, and a frame
    // costs a few milliseconds there when a run of frames is one call,
    // less than a second browser's boot would save.
    return await withPool(
      root,
      { workers: 1, scale: 1, captures: (info) => [framesOf(info)] },
      async (pool) => {
        const { info } = pool;
        offset = scopeOf(info, options.scene).first;
        const { first } = framesOf(info);
        const chunks = Array.from({ length: Math.ceil(count / MAX_CHUNK) }, (_, i) =>
          Array.from(
            { length: Math.min(MAX_CHUNK, count - i * MAX_CHUNK) },
            (_, j) => first + i * MAX_CHUNK + j,
          ),
        );
        const keep = rowFilter(options, info.clips);
        const probed = (
          await pool.map(chunks, async (session, chunk, signal) =>
            (await session.probeRun(chunk, signal)).map((elements) =>
              rowsOf(elements).filter(keep),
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
  // Frames come in order and rows back to front, so insertion order is the output's.
  const tracks = new Map<number, { row: Row; states: (State | undefined)[] }>();
  frames.forEach((rows, i) => {
    for (const row of rows) {
      let track = tracks.get(row.id);
      if (track === undefined) {
        track = { row, states: Array.from({ length: frames.length }, () => undefined) };
        tracks.set(row.id, track);
      }
      const { element, exact } = row;
      track.states[i] = {
        shown: { ...element.rect, opacity: element.opacity },
        exact: { ...exact.rect, opacity: exact.opacity },
        text: element.text,
      };
    }
  });
  const perSource = new Map<string, number>();
  for (const { row } of tracks.values()) {
    perSource.set(row.element.source, (perSource.get(row.element.source) ?? 0) + 1);
  }
  const taken = new Set<string>();
  return [...tracks.values()].map(({ row, states }) => {
    const { source, clip, tag } = row.element;
    let place: string | undefined;
    if (perSource.get(source)! > 1) {
      const base = String(row.nth + 1);
      place = base;
      // A removed element's place taken by a later one: `#2b`, `#2c`.
      for (let n = 1; taken.has(`${source}#${place}`); n++) {
        place = `${base}${String.fromCharCode(97 + n)}`;
      }
      taken.add(`${source}#${place}`);
    }
    return {
      element: {
        key: place === undefined ? source : `${source}#${place}`,
        ...(clip === undefined ? {} : { clip }),
        source,
        tag,
        runs: runsOf(states, from),
      },
      place,
      states,
    };
  });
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
    /** Each member's lines; they differ only in the states of lines that have one. */
    lines: Line[][];
    text: string | undefined;
    alike: string;
  }[] = [];
  for (const followed of elements) {
    const { element, states } = followed;
    const text = element.runs.find((run) => run.text !== undefined)?.text;
    const lines = linesOf(states, from);
    const alike = JSON.stringify([
      element.source,
      element.tag,
      element.clip,
      text,
      lines.map((line) => ("state" in line ? [line.frames, placeless(line.state)] : line)),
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
          : `${element.source}#${places(members)} ${element.tag} ×${members.length}`,
        ...(element.clip === undefined ? [] : [element.clip]),
        ...(text === undefined ? [] : [JSON.stringify(text)]),
      ].join(" · ");
      return [
        head,
        ...lines[0]!.map((line, i) => {
          const what =
            "state" in line
              ? every(
                  lines.map((own) => (own[i] as { state: State }).state),
                  text,
                )
              : line.what;
          return `  ${line.frames.padEnd(width)}  ${what}`;
        }),
      ];
    }),
  ].join("\n");
}

function linesOf(states: (State | undefined)[], from: number): Line[] {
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
    lines.push({ frames: label(i, j), state });
    i = j;
    while (i + 1 < n && states[i + 1] !== undefined) {
      if (sameExact(states[i + 1]!, states[i]!)) {
        i++;
        continue;
      }
      const end = moveEnd(states, i);
      const what = move(states, i, end, from);
      // Motion under half a pixel or a hundredth of opacity prints nothing.
      if (what !== "") lines.push({ frames: label(i, end), what });
      i = end;
    }
    i++;
  }
  return lines;
}

/** Every value but where it shows: what elements sharing a block agree on. */
function placeless(state: State): string {
  const { w, h, opacity } = state.shown;
  return JSON.stringify([w, h, opacity, state.text]);
}

/** `1-6` when the members' places run on, else `1,3,5`. */
function places(members: Followed[]): string {
  const all = members.map(({ place }) => place!);
  const numbers = all.map(Number);
  const consecutive = numbers.every(
    (n, i) => Number.isInteger(n) && (i === 0 || n === numbers[i - 1]! + 1),
  );
  return consecutive ? `${all[0]}-${all.at(-1)}` : all.join(",");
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

function move(states: (State | undefined)[], a: number, b: number, from: number): string {
  const start = states[a]!;
  const end = states[b]!;
  const middle = states[Math.round((a + b) / 2)]!;
  const parts: string[] = [];
  for (const p of PROPERTIES) {
    if (start.shown[p] === end.shown[p]) continue;
    const values = b - a >= 2 ? [start, middle, end] : [start, end];
    parts.push(`${p} ${values.map((state) => state.shown[p]).join("→")}`);
  }
  // Every text the move shows, from the frame it starts on: a word that
  // shows for one frame, or one that comes back, is not lost.
  const texts: [number, string][] = [];
  for (let i = a; i <= b; i++) {
    const text = JSON.stringify(states[i]!.text ?? "");
    if (texts.at(-1)?.[1] !== text) texts.push([from + i, text]);
  }
  if (texts.length > 1) {
    const at = ([frame, text]: [number, string]) => `f${frame} ${text}`;
    parts.push(
      texts.length <= MAX_TEXTS
        ? `text ${texts[0]![1]}, ${texts.slice(1).map(at).join(", ")}`
        : `text ${texts[0]![1]} … ${at(texts.at(-1)!)} (${texts.length - 1} changes)`,
    );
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
