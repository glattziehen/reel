import { withPool } from "../browser/pool.ts";
import type { VideoInfo } from "../browser/session.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import { union } from "../checks/text.ts";
import { clipNamed, shift } from "../render/encode.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import { scopeOf, Timeline, videoFrames } from "./pick.ts";

/** The plan's `FrameDump`: one frame as text. */
export type FrameDump = {
  /** Counted from the scope's first frame: the clip's with `--scene`. */
  frame: number;
  seconds: number;
  /** Elements that paint something visible, in paint order, back to front. */
  elements: DumpElement[];
  findings: Finding[];
};

export type DumpElement = {
  /** Innermost named clip. */
  clip?: string;
  /** The JSX line that drew it: `src/scenes/intro.tsx:9`. */
  source: string;
  tag: string;
  /** Its text with that of inline children folded in; at most `MAX_TEXT` graphemes. */
  text?: string;
  /** Whole canvas pixels. */
  rect: Rect;
  /** Composited opacity, two decimals. */
  opacity: number;
  /** Paint order among the rows, 0 at the back. */
  z: number;
};

/**
 * A row, what identifies its element across frames, and its box and opacity
 * unrounded: motion slower than a pixel a frame still moves every frame.
 */
export type Row = {
  element: DumpElement;
  nth: number;
  id: number;
  clipId: string | undefined;
  exact: { rect: Rect; opacity: number };
};

/** `--clip` and `--source`: which rows to keep. */
export type Narrow = { clip?: string; source?: string };

const MAX_TEXT = 80;
/** The text view collapses runs of at least this many like rows. */
const MIN_RUN = 3;
/** Table columns pad to at most this width; a longer cell widens only its own row. */
const MAX_COLUMN = 40;

/**
 * Probes frame `at` (local to the clip named `scene`, if given; negative
 * counts from the end) in one
 * browser. Returns the dump and its text view, headed by the frame's label.
 */
export async function inspectFrame(
  root: string,
  options: { video: string; at: number; scene?: string } & Narrow,
): Promise<{ dump: FrameDump; text: string }> {
  let offset = 0;
  try {
    // Footage is extracted for the probed frame only.
    const frameOf = (info: VideoInfo) =>
      videoFrames(scopeOf(info, options.scene), [options.at], "--at")[0]!;
    const captures = (info: VideoInfo) => [{ first: frameOf(info), end: frameOf(info) + 1 }];
    const pooled = { workers: 1, scale: 1, video: options.video, captures };
    return await withPool(root, pooled, async (pool) => {
      const { info } = pool;
      const scope = scopeOf(info, options.scene);
      offset = scope.first;
      const frame = frameOf(info);
      const [probed] = await pool.map([frame], (session, one, signal) =>
        session.probe(one, signal),
      );
      const dump: FrameDump = {
        frame: frame - scope.first,
        seconds: Number(((frame - scope.first) / info.fps).toFixed(3)),
        elements: rowsOf(probed!)
          .filter(rowFilter(options, info.clips))
          .map((row) => row.element),
        findings: shift(pool.findings(), offset),
      };
      return { dump, text: formatDump(new Timeline(info).label(frame, scope), dump.elements) };
    });
  } catch (error) {
    // With --scene, frame numbers are the clip's own.
    if (error instanceof FindingsError) throw new FindingsError(shift(error.findings, offset));
    throw error;
  }
}

/**
 * The rows of a probe: elements that are not folded into their parent's text,
 * are `visibility: visible`, have a box with some part inside the canvas and
 * their clipping ancestors, and paint text or a box; in paint order.
 */
export function rowsOf(elements: ProbedElement[]): Row[] {
  const folded = (index: number): boolean => {
    const element = elements[index]!;
    if (!element.inline || element.parent === null) return false;
    const parent = elements[element.parent]!;
    // A parent without a box (`display: contents`) shows no row to fold into.
    return parent.visibility === element.visibility && parent.rect.w > 0 && parent.rect.h > 0;
  };
  // A folded child clipped out of sight adds nothing: rows show what is visible.
  const shown = (element: ProbedElement) => element.visible.w > 0 && element.visible.h > 0;
  const textOf = (element: ProbedElement): string =>
    element.content
      .map((part) => {
        if (typeof part === "string") return part;
        const child = elements[part]!;
        return folded(part) ? (shown(child) ? textOf(child) : " ") : " ";
      })
      .join("");
  const rows = elements.flatMap((element, index) => {
    if (folded(index) || !element.visibility) return [];
    const { rect, visible } = element;
    if (rect.w <= 0 || rect.h <= 0 || visible.w <= 0 || visible.h <= 0) return [];
    const text = textOf(element).replace(/\s+/g, " ").trim();
    if (text === "" && element.paints.length === 0) return [];
    return [{ element, text }];
  });
  rows.sort((a, b) => a.element.z - b.element.z);
  return rows.map(({ element, text }, z) => ({
    element: {
      ...(element.clip === undefined ? {} : { clip: element.clip }),
      source: element.source,
      tag: element.tag,
      ...(text === "" ? {} : { text: truncate(text) }),
      rect: rounded(element.rect),
      opacity: Math.round(element.opacity * 100) / 100,
      z,
    },
    nth: element.nth,
    id: element.id,
    clipId: element.clipId,
    exact: { rect: element.rect, opacity: element.opacity },
  }));
}

/**
 * Whether `--clip` and `--source` keep a row: it is inside the named clip,
 * at any depth, and drawn by the file or line (`src/a.tsx`, `src/a.tsx:9`).
 * Kept rows keep their `z` among all rows, so paint order still compares.
 */
export function rowFilter(narrow: Narrow, clips: ClipInfo[]): (row: Row) => boolean {
  const { clip, source } = narrow;
  let inside: Set<string> | undefined;
  if (clip !== undefined) {
    clipNamed(clips, clip);
    inside = new Set();
    // Parents come before their children.
    for (const one of clips) {
      if (one.name === clip || (one.parentId !== null && inside.has(one.parentId))) {
        inside.add(one.id);
      }
    }
  }
  return (row) =>
    (inside === undefined || (row.clipId !== undefined && inside.has(row.clipId))) &&
    (source === undefined ||
      row.element.source === source ||
      row.element.source.startsWith(`${source}:`));
}

/** At most `MAX_TEXT` graphemes, the last `…` when cut, so no emoji or accent is split. */
function truncate(text: string): string {
  const graphemes = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)];
  if (graphemes.length <= MAX_TEXT) return text;
  return `${graphemes
    .slice(0, MAX_TEXT - 1)
    .map((grapheme) => grapheme.segment)
    .join("")}…`;
}

function rounded(rect: Rect): Rect {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  return { x, y, w: Math.round(rect.x + rect.w) - x, h: Math.round(rect.y + rect.h) - y };
}

/** One line of the text view: a row, or a run of like rows collapsed into one. */
type Line = Omit<DumpElement, "z"> & { z: string; count: number };

/**
 * The rows for reading, under `heading`. Consecutive rows without text that
 * share a clip, source line, tag, size and opacity collapse into one line
 * with their bounds and a count: particles, chart bars, grid cells.
 */
function formatDump(heading: string, rows: DumpElement[]): string {
  const alike = (a: DumpElement, b: DumpElement) =>
    b.text === undefined &&
    b.clip === a.clip &&
    b.source === a.source &&
    b.tag === a.tag &&
    b.opacity === a.opacity &&
    b.rect.w === a.rect.w &&
    b.rect.h === a.rect.h;
  const lines: Line[] = [];
  for (let i = 0; i < rows.length;) {
    const first = rows[i]!;
    let end = i + 1;
    if (first.text === undefined) while (end < rows.length && alike(first, rows[end]!)) end++;
    if (end - i >= MIN_RUN) {
      const run = rows.slice(i, end);
      lines.push({
        ...first,
        z: `${first.z}-${run.at(-1)!.z}`,
        rect: union(run.map((row) => row.rect))!,
        count: run.length,
      });
      i = end;
    } else {
      lines.push({ ...first, z: String(first.z), count: 1 });
      i++;
    }
  }
  const count = `${rows.length} ${rows.length === 1 ? "element" : "elements"}, back to front`;
  return [`${heading} · ${count}`, ...table(lines)].join("\n");
}

function table(lines: Line[]): string[] {
  const header = ["z", "clip", "source", "tag", "x", "y", "w", "h", "opacity", "text"];
  const cells = lines.map((line) => [
    line.z,
    line.clip ?? "",
    line.count === 1 ? line.source : `${line.source} ×${line.count}`,
    line.tag,
    String(line.rect.x),
    String(line.rect.y),
    String(line.rect.w),
    String(line.rect.h),
    String(line.opacity),
    line.text === undefined ? "" : JSON.stringify(line.text),
  ]);
  const numeric = new Set([0, 4, 5, 6, 7, 8]);
  const widths = header.map((title, column) =>
    Math.min(MAX_COLUMN, Math.max(title.length, ...cells.map((line) => line[column]!.length))),
  );
  return [header, ...cells].map((line) =>
    line
      .map((cell, column) =>
        column === line.length - 1
          ? cell
          : numeric.has(column)
            ? cell.padStart(widths[column]!)
            : cell.padEnd(widths[column]!),
      )
      .join("  ")
      .trimEnd(),
  );
}
