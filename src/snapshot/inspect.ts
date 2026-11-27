import { withPool } from "../browser/pool.ts";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import { framesOf } from "../runtime/frames.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import { label } from "./review.ts";
import { seconds } from "./snapshot.ts";

export type FrameDump = {
  /** The frame's time: the requested time moved to the nearest frame. */
  t: number;
  /** Elements that paint something visible, in paint order, back to front. */
  elements: DumpElement[];
  findings: Finding[];
};

export type DumpElement = {
  /** Mount id; `.` for the project root. */
  module: string;
  /** Names exactly this element: `resolve(module, selector)` in the page. */
  selector: string;
  /** Its text with that of inline children folded in; at most `MAX_TEXT` graphemes. */
  text?: string;
  /** Whole canvas pixels. */
  rect: Rect;
  /** Composited opacity, two decimals. */
  opacity: number;
  /** Paint order among the rows, 0 at the back. */
  z: number;
};

const MAX_TEXT = 80;
/** The text table collapses runs of at least this many like siblings. */
const MIN_RUN = 3;
/** Table columns pad to at most this width; a longer cell widens only its own row. */
const MAX_COLUMN = 40;

/** The sibling selector a row shares with like siblings, and how many elements it names. */
export type Group = { selector: string; size: number };

/** Probes the module's frame nearest `t` in one browser. */
export async function inspectFrame(
  ref: ModuleRef,
  t: number,
): Promise<{ dump: FrameDump; groups: Group[] }> {
  return withPool(ref, { workers: 1, scale: 1 }, async (pool) => {
    const frame = Math.round(t * pool.fps);
    const frames = framesOf(pool.duration, pool.fps);
    if (frame < 0 || frame >= frames) {
      throw new Error(`t=${t} s is outside the module, [0, ${seconds(frames / pool.fps)}) s`);
    }
    const [elements] = await pool.map([frame], (session, n, signal) =>
      session.probe(n / pool.fps, signal),
    );
    const { dump, groups } = frameDump(frame / pool.fps, elements!);
    return { dump: { ...dump, findings: pool.findings() }, groups };
  });
}

/**
 * The rows of a probe: elements that are not folded into their parent's text,
 * are `visibility: visible`, have a box with some part inside the canvas and
 * their clipping ancestors, and paint text or a box.
 */
export function frameDump(
  t: number,
  elements: ProbedElement[],
): { dump: Omit<FrameDump, "findings">; groups: Group[] } {
  const folded = (index: number): boolean => {
    const element = elements[index]!;
    return (
      element.inline &&
      element.parent !== null &&
      elements[element.parent]!.visibility === element.visibility
    );
  };
  const textOf = (element: ProbedElement): string =>
    element.content
      .map((part) =>
        typeof part === "string" ? part : folded(part) ? textOf(elements[part]!) : " ",
      )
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
  return {
    dump: {
      t,
      elements: rows.map(({ element, text }, z) => ({
        module: label(element.module),
        selector: element.selector,
        ...(text === "" ? {} : { text: truncate(text) }),
        rect: rounded(element.rect),
        opacity: Math.round(element.opacity * 100) / 100,
        z,
      })),
    },
    groups: rows.map(({ element }) => ({ selector: element.group, size: element.groupSize })),
  };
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

/** One text-table line: a row, or a run of like siblings collapsed under the selector that names exactly them. */
type Line = {
  z: string;
  module: string;
  selector: string;
  rect: Rect;
  opacity: number;
  text?: string;
};

/**
 * Rows for reading. Consecutive rows without text in one module that share a
 * sibling selector naming exactly them (`groups`), with the same size and
 * opacity, collapse into one line: particles, chart bars, grid cells.
 */
export function formatDump(dump: Omit<FrameDump, "findings">, groups: Group[]): string {
  const rows = dump.elements;
  const alike = (a: number, b: number) =>
    rows[b]!.text === undefined &&
    rows[b]!.module === rows[a]!.module &&
    rows[b]!.opacity === rows[a]!.opacity &&
    rows[b]!.rect.w === rows[a]!.rect.w &&
    rows[b]!.rect.h === rows[a]!.rect.h &&
    groups[b]!.selector === groups[a]!.selector;
  const lines: Line[] = [];
  for (let i = 0; i < rows.length;) {
    const first = rows[i]!;
    let end = i + 1;
    if (first.text === undefined) while (end < rows.length && alike(i, end)) end++;
    if (end - i >= MIN_RUN && groups[i]!.size === end - i) {
      const run = rows.slice(i, end);
      lines.push({
        z: `${first.z}-${run.at(-1)!.z}`,
        module: first.module,
        selector: `${groups[i]!.selector} ×${run.length}`,
        rect: bounds(run.map((row) => row.rect)),
        opacity: first.opacity,
      });
      i = end;
    } else {
      lines.push({ ...first, z: String(first.z) });
      i++;
    }
  }
  return [
    `t=${seconds(dump.t)}s · ${rows.length} ${rows.length === 1 ? "element" : "elements"}, back to front`,
    ...table(lines),
  ].join("\n");
}

function bounds(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  return { x, y, w: right - x, h: bottom - y };
}

function table(lines: Line[]): string[] {
  const header = ["z", "module", "selector", "x", "y", "w", "h", "opacity", "text"];
  const cells = lines.map((line) => [
    line.z,
    line.module,
    line.selector,
    String(line.rect.x),
    String(line.rect.y),
    String(line.rect.w),
    String(line.rect.h),
    String(line.opacity),
    line.text === undefined ? "" : JSON.stringify(line.text),
  ]);
  const numeric = new Set([0, 3, 4, 5, 6, 7]);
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
