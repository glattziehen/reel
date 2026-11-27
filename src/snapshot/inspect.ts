import { withPool } from "../browser/pool.ts";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import { framesOf } from "../runtime/frames.ts";
import type { Rect, VisibleElement } from "../runtime/probe.ts";
import { label } from "./review.ts";
import { seconds } from "./snapshot.ts";

export type FrameDump = {
  /** The frame's time: the requested time moved to the nearest frame. */
  t: number;
  /** Visible elements in paint order, back to front. */
  elements: DumpElement[];
};

export type DumpElement = {
  /** Mount id; `.` for the project root. */
  module: string;
  selector: string;
  /** At most `MAX_TEXT` characters. */
  text?: string;
  /** Whole canvas pixels. */
  rect: Rect;
  /** Composited opacity, two decimals. */
  opacity: number;
  /** Paint order, 0 at the back. */
  z: number;
  /** Several like siblings in one row: `selector` matches them all, `rect` bounds them. */
  count?: number;
};

const MAX_TEXT = 80;
/** Runs of at least this many like siblings without text collapse into one row. */
const MIN_RUN = 3;

/** Probes the module's frame nearest `t` in one browser. */
export async function inspectFrame(
  ref: ModuleRef,
  t: number,
): Promise<{ dump: FrameDump; findings: Finding[] }> {
  return withPool(ref, { workers: 1, scale: 1 }, async (pool) => {
    const frame = Math.round(t * pool.fps);
    const frames = framesOf(pool.duration, pool.fps);
    if (frame < 0 || frame >= frames) {
      throw new Error(`t=${t} s is outside the module, [0, ${seconds(frames / pool.fps)}) s`);
    }
    const [elements] = await pool.map([frame], (session, n, signal) =>
      session.probe(n / pool.fps, signal),
    );
    return { dump: frameDump(frame / pool.fps, elements!), findings: pool.findings() };
  });
}

/** Rounds, truncates and collapses a probe into the compact `FrameDump`. */
export function frameDump(t: number, elements: VisibleElement[]): FrameDump {
  const rows: DumpElement[] = [];
  for (let i = 0; i < elements.length;) {
    const first = elements[i]!;
    let end = i + 1;
    if (first.text === undefined) {
      while (
        end < elements.length &&
        elements[end]!.text === undefined &&
        elements[end]!.module === first.module &&
        elements[end]!.group === first.group
      ) {
        end++;
      }
    }
    const run = end - i >= MIN_RUN ? elements.slice(i, end) : [first];
    rows.push(row(run));
    i += run.length;
  }
  return { t, elements: rows };
}

function row(run: VisibleElement[]): DumpElement {
  const first = run[0]!;
  const text = first.text;
  return {
    module: label(first.module),
    selector: run.length > 1 ? first.group : first.selector,
    ...(text === undefined
      ? {}
      : { text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text }),
    rect: rounded(run.map((element) => element.rect)),
    opacity: Math.round(Math.max(...run.map((element) => element.opacity)) * 100) / 100,
    z: first.z,
    ...(run.length > 1 ? { count: run.length } : {}),
  };
}

/** The bounds of `rects` in whole pixels. */
function rounded(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(right) - Math.round(x),
    h: Math.round(bottom) - Math.round(y),
  };
}

/** One aligned row per element, for agents that read text rather than JSON. */
export function formatDump(dump: FrameDump): string {
  const header = ["z", "module", "selector", "x", "y", "w", "h", "opacity", "text"];
  const cells = dump.elements.map((element) => [
    String(element.z),
    element.module,
    element.count === undefined ? element.selector : `${element.selector} ×${element.count}`,
    String(element.rect.x),
    String(element.rect.y),
    String(element.rect.w),
    String(element.rect.h),
    String(element.opacity),
    element.text === undefined ? "" : JSON.stringify(element.text),
  ]);
  const numeric = new Set([0, 3, 4, 5, 6, 7]);
  const widths = header.map((title, column) =>
    Math.max(title.length, ...cells.map((line) => line[column]!.length)),
  );
  const lines = [header, ...cells].map((line) =>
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
  const count = `${dump.elements.length} ${dump.elements.length === 1 ? "row" : "rows"}`;
  return [`t=${seconds(dump.t)}s · ${count}, back to front`, ...lines].join("\n");
}
