// `reel inspect --range`: how each element's box, opacity and text change
// over a run of frames, as text an agent reads instead of many images.
// The shapes and the reading rules are in the plan (Interfaces: `MotionDump`).

import { withPool } from "../browser/pool.ts";
import type { VideoInfo } from "../browser/session.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import { shift } from "../render/encode.ts";
import type { Rect } from "../runtime/probe.ts";
import { rowFilter, rowsOf, type Narrow, type Row } from "./inspect.ts";
import { scopeOf, scopeRange } from "./pick.ts";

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
   * first frame it shows; `#2b`, `#2c`, … for later elements first seen in that place.
   */
  key: string;
  clip?: string;
  source: string;
  tag: string;
  /** Runs of frames with the same rounded state; a frame it is not a row on is in none. */
  runs: MotionRun[];
};

export type MotionRun = { from: number; to: number; rect: Rect; opacity: number; text?: string };

/**
 * Frames in one call to the page. The call must finish within the capture
 * timeout, so a slow frame (100 ms on a thousand elements) leaves ample
 * room; a round trip per 60 frames costs next to nothing.
 */
const MAX_CHUNK = 60;
/** A move lists a text's every value up to this many; beyond, its first and last and the count. */
const MAX_TEXTS = 4;

const PROPERTIES = ["x", "y", "w", "h", "opacity"] as const;
type Property = (typeof PROPERTIES)[number];

/** One element on one frame: the rounded values printed, the exact ones that tell motion from rest. */
type State = { shown: Values; exact: Values; text: string | undefined };
type Values = Record<Property, number>;

/** An element on frame `from + i`; an element's are in frame order, frames it does not show on left out. */
type Seen = { i: number; state: State };

type Followed = {
  element: MotionElement;
  /** What follows `#` in the key, if anything. */
  place: string | undefined;
  seen: Seen[];
};

/** A line of an element's block: every value where it shows (`state`), or a move or `gone` (`what`). */
type Line = { frames: string; state: State } | { frames: string; what: string };

/**
 * Probes frames `from` to `to` (local to the clip named `scene`, if given;
 * negative ones count from its end)
 * in one browser and follows each element, by its DOM node, across them.
 */
export async function inspectRange(
  root: string,
  options: { video: string; from: number; to: number; scene?: string } & Narrow,
): Promise<{ dump: MotionDump; text: string }> {
  let offset = 0;
  // Resolved from the booted video: a negative end counts from the scope's end.
  let from = options.from;
  let to = options.to;
  try {
    // Resolves the scope once, from the booted video, before anything is captured.
    const capture = (info: VideoInfo) => {
      const scope = scopeOf(info, options.scene);
      [from, to] = scopeRange(scope, [options.from, options.to]);
      offset = scope.first;
      return [{ first: offset + from, end: offset + to + 1 }];
    };
    // One browser: a node's identity holds within its page, and a frame
    // costs a few milliseconds there when a run of frames is one call,
    // less than a second browser's boot would save.
    return await withPool(
      root,
      { workers: 1, scale: 1, video: options.video, captures: capture },
      async (pool) => {
        const { info } = pool;
        const count = to - from + 1;
        const first = offset + from;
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
        const elements = follow(probed, from);
        const dump: MotionDump = {
          from,
          to,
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

/** Each element's frames, `frames[i]` being frame `from + i`. */
function follow(frames: Row[][], from: number): Followed[] {
  // Frames come in order and rows back to front, so insertion order is the output's.
  const tracks = new Map<number, { row: Row; seen: Seen[] }>();
  frames.forEach((rows, i) => {
    for (const row of rows) {
      let track = tracks.get(row.id);
      if (track === undefined) {
        track = { row, seen: [] };
        tracks.set(row.id, track);
      }
      const { element, exact } = row;
      track.seen.push({
        i,
        state: {
          shown: { ...element.rect, opacity: element.opacity },
          exact: { ...exact.rect, opacity: exact.opacity },
          text: element.text,
        },
      });
    }
  });
  const perSource = new Map<string, number>();
  for (const { row } of tracks.values()) {
    perSource.set(row.element.source, (perSource.get(row.element.source) ?? 0) + 1);
  }
  // Elements first seen so far in each place of each line.
  const occupants = new Map<string, number>();
  return [...tracks.values()].map(({ row, seen }) => {
    const { source, clip, tag } = row.element;
    let place: string | undefined;
    if (perSource.get(source)! > 1) {
      const base = `${source}#${row.nth + 1}`;
      const before = occupants.get(base) ?? 0;
      occupants.set(base, before + 1);
      place = `${row.nth + 1}${before === 0 ? "" : letters(before)}`;
    }
    return {
      element: {
        key: place === undefined ? source : `${source}#${place}`,
        ...(clip === undefined ? {} : { clip }),
        source,
        tag,
        runs: runsOf(seen, from),
      },
      place,
      seen,
    };
  });
}

/** `b` for 1, … `z` for 25, `aa` for 26: letters counted from `a` as 0, any length. */
function letters(n: number): string {
  let rest = n + 1;
  let out = "";
  while (rest > 0) {
    rest--;
    out = String.fromCharCode(97 + (rest % 26)) + out;
    rest = Math.floor(rest / 26);
  }
  return out;
}

function runsOf(seen: Seen[], from: number): MotionRun[] {
  const runs: MotionRun[] = [];
  seen.forEach(({ i, state }, k) => {
    const last = runs.at(-1);
    const before = seen[k - 1];
    if (last !== undefined && before?.i === i - 1 && sameShown(before.state, state)) {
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
  const count = to - from + 1;
  const span = from === to ? `f${from}` : `f${from}-${to}`;
  const moving = elements.filter(({ element }) => {
    const [run] = element.runs;
    return element.runs.length > 1 || run!.from !== from || run!.to !== to;
  }).length;
  const heading = `${span} · ${seconds(from, fps)}-${seconds(to, fps)}s · ${elements.length} ${
    elements.length === 1 ? "element" : "elements"
  }, ${moving} ${moving === 1 ? "changes" : "change"}`;
  const blocks: {
    /** Each member with its lines; they differ only in the states of lines that have one. */
    members: { followed: Followed; lines: Line[] }[];
    text: string | undefined;
    alike: string;
  }[] = [];
  for (const followed of elements) {
    const { element, seen } = followed;
    const text = element.runs.find((run) => run.text !== undefined)?.text;
    const lines = linesOf(seen, from, count);
    const alike = JSON.stringify([
      element.source,
      element.tag,
      element.clip,
      text,
      // Only where it first shows may members differ in place; a return is compared whole.
      lines.map((line, i) =>
        "state" in line
          ? [line.frames, i === 0 ? placeless(line.state) : line.state.shown, line.state.text]
          : line,
      ),
    ]);
    const last = blocks.at(-1);
    if (last?.alike === alike) last.members.push({ followed, lines });
    else blocks.push({ members: [{ followed, lines }], text, alike });
  }
  // Loops, not `Math.max(...)`: a large dump has more lines than a call takes arguments.
  let width = 0;
  for (const { members } of blocks) {
    for (const { frames } of members[0]!.lines) width = Math.max(width, frames.length);
  }
  return [
    heading,
    ...blocks.flatMap(({ members, text }) => {
      const { element } = members[0]!.followed;
      const head = [
        members.length === 1
          ? `${element.key} ${element.tag}`
          : `${element.source}#${places(members.map(({ followed }) => followed.place!))} ${element.tag} ×${members.length}`,
        ...(element.clip === undefined ? [] : [element.clip]),
        ...(text === undefined ? [] : [JSON.stringify(text)]),
      ].join(" · ");
      return [
        head,
        ...members[0]!.lines.map((line, i) => {
          const what =
            "state" in line
              ? every(
                  members.map(({ lines }) => (lines[i] as { state: State }).state),
                  text,
                )
              : line.what;
          return `  ${line.frames.padEnd(width)}  ${what}`;
        }),
      ];
    }),
  ].join("\n");
}

/** The lines of an element seen on `seen` of `count` frames. */
function linesOf(seen: Seen[], from: number, count: number): Line[] {
  const lines: Line[] = [];
  const label = (a: number, b: number) => (a === b ? `f${from + a}` : `f${from + a}-${from + b}`);
  // Whether `seen[k + 1]` is the frame after `seen[k]`.
  const next = (k: number) => k + 1 < seen.length && seen[k + 1]!.i === seen[k]!.i + 1;
  let k = 0;
  while (k < seen.length) {
    const { state } = seen[k]!;
    let j = k;
    while (next(j) && sameExact(seen[j + 1]!.state, state)) j++;
    lines.push({ frames: label(seen[k]!.i, seen[j]!.i), state });
    k = j;
    while (next(k)) {
      if (sameExact(seen[k + 1]!.state, seen[k]!.state)) {
        k++;
        continue;
      }
      const end = moveEnd(seen, k);
      const what = move(seen, k, end, from);
      // Motion under half a pixel or a hundredth of opacity prints nothing.
      if (what !== "") lines.push({ frames: label(seen[k]!.i, seen[end]!.i), what });
      k = end;
    }
    const after = seen[k]!.i + 1;
    if (after < count) lines.push({ frames: label(after, after), what: "gone" });
    k++;
  }
  return lines;
}

/** Every value but where it shows: what elements sharing a block agree on where they first show. */
function placeless(state: State): unknown[] {
  const { w, h, opacity } = state.shown;
  return [w, h, opacity];
}

/** `1-6` when the places run on, else `1,3,5`. */
function places(all: string[]): string {
  const numbers = all.map(Number);
  const consecutive = numbers.every(
    (n, i) => Number.isInteger(n) && (i === 0 || n === numbers[i - 1]! + 1),
  );
  return consecutive ? `${all[0]}-${all.at(-1)}` : all.join(",");
}

/**
 * The last of `seen` in the move that starts at `seen[k]`: every frame
 * follows the one before and differs from it, and no value turns back.
 */
function moveEnd(seen: Seen[], k: number): number {
  const direction: Partial<Record<Property, number>> = {};
  let end = k;
  for (let m = k + 1; m < seen.length; m++) {
    if (seen[m]!.i !== seen[m - 1]!.i + 1) break;
    const a = seen[m - 1]!.state;
    const b = seen[m]!.state;
    if (sameExact(a, b)) break;
    const signs = PROPERTIES.map((p) => [p, Math.sign(b.exact[p] - a.exact[p])] as const);
    if (signs.some(([p, sign]) => sign !== 0 && (direction[p] ?? sign) !== sign)) break;
    for (const [p, sign] of signs) if (sign !== 0) direction[p] = sign;
    end = m;
  }
  return end;
}

/** The move from `seen[a]` to `seen[b]`, consecutive frames. */
function move(seen: Seen[], a: number, b: number, from: number): string {
  const samples = (b - a >= 2 ? [a, Math.round((a + b) / 2), b] : [a, b]).map(
    (k) => seen[k]!.state,
  );
  const parts: string[] = [];
  for (const p of PROPERTIES) {
    const values = samples.map((state) => state.shown[p]);
    // Rounding can return a value to where it started: `w 10→11→10`.
    if (values.every((value) => value === values[0])) continue;
    parts.push(`${p} ${values.join("→")}`);
  }
  // Every text the move shows, from the frame it starts on: a word that
  // shows for one frame, or one that comes back, is not lost.
  const texts: [number, string][] = [];
  for (let k = a; k <= b; k++) {
    const { i, state } = seen[k]!;
    const text = state.text ?? "";
    if (texts.at(-1)?.[1] !== text) texts.push([from + i, text]);
  }
  if (texts.length > 1) {
    const quoted = (text: string) => JSON.stringify(text);
    const at = ([frame, text]: [number, string]) => `f${frame} ${quoted(text)}`;
    parts.push(
      texts.length <= MAX_TEXTS
        ? `text ${quoted(texts[0]![1])}, ${texts.slice(1).map(at).join(", ")}`
        : `text ${quoted(texts[0]![1])} … ${at(texts.at(-1)!)} (${texts.length - 1} changes)`,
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
    let low = Infinity;
    let high = -Infinity;
    for (const state of states) {
      low = Math.min(low, state.shown[p]);
      high = Math.max(high, state.shown[p]);
    }
    return `${p} ${low === high ? low : `${low}…${high}`}`;
  }).join(" ");
  const own = states[0]!.text;
  return own === text ? values : `${values} text ${JSON.stringify(own ?? "")}`;
}

function seconds(frame: number, fps: number): string {
  return (frame / fps).toFixed(2);
}
