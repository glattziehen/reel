import type { ModuleInfo } from "../runtime/index.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import { finding, type Observation } from "./findings.ts";
import { differingRect } from "./png.ts";
import type { ScreenWindow } from "./sample.ts";

/**
 * The times the alternate view seeks before it captures sample `t` again.
 * The sweep compares that capture with the forward view's, which reached `t`
 * from a fresh page through earlier samples only, as `render` does. In order:
 * - the frame just before `t`, so state latched on an unsampled neighbour
 *   shows;
 * - `t` itself, so the capture is a second visit, not a first;
 * - a frame before the module on screen at `t` (the frame before its first,
 *   or frame 0), so the page has played through earlier time;
 * - a frame after it (the frame after its last, or the last frame), so the
 *   page has passed every tween up to there and comes back to `t` backwards
 *   and, when another module follows, from inside that module, which hides
 *   this one and shows it again.
 * Seeks without a capture are cheap: about 1 ms each on an eleven-module
 * project.
 */
export function alternatePath(
  t: number,
  fps: number,
  total: number,
  windows: ScreenWindow[],
): number[] {
  const frame = Math.round(t * fps);
  const leaf = leafAt(frame, total, windows);
  const path = [frame - 1, frame, leaf.first > 0 ? leaf.first - 1 : 0];
  const later = leaf.end < total ? leaf.end : total - 1;
  if (later > frame) path.push(later);
  return path.filter((n, i) => n >= 0 && n !== path[i - 1]).map((n) => n / fps);
}

/**
 * `nondeterministic_frame` when the two captures of sample `t` differ, with
 * the bounding rect of the differing pixels. `elements` are what either view
 * showed at `t`; a module is named only when its elements alone paint inside
 * the rect, since a difference in one module's pixels can come from any
 * module's code.
 */
export function compareFrames(
  t: number,
  forward: Buffer,
  alternate: Buffer,
  elements: ProbedElement[],
  modules: ModuleInfo[],
): Observation[] {
  const rect = differingRect(forward, alternate);
  if (rect === undefined) return [];
  const painters = elements.filter(
    (element) => paints(element) && intersects(element.visible, rect),
  );
  const mounts = [...new Set(painters.map((element) => element.module))].sort();
  const paths = [
    ...new Set(mounts.map((id) => modules.find((module) => module.id === id)?.path ?? id)),
  ];
  // The elements name where to look; a selector alone is ambiguous across modules.
  const selectors = [
    ...new Set(painters.filter((element) => element.selector !== ":host").map((e) => e.selector)),
  ];
  const named =
    selectors.length === 0 || selectors.length > 3
      ? ""
      : `; elements there: ${selectors.join(", ")}`;
  const where =
    paths.length === 0
      ? ""
      : ` (painted there: ${paths.map((path) => (path === "" ? "the root module" : path)).join(", ")}${named})`;
  return [
    {
      ...finding("nondeterministic_frame", {
        ...(paths.length === 1
          ? { file: paths[0] === "" ? "scene.js" : `${paths[0]}/scene.js` }
          : {}),
        rect,
        message: `the frame is not a function of t: a fresh page that reached t through earlier times only and one that visited other times and came back give different pixels${where}`,
        fix: "draw everything from t alone: never tween one property with two overlapping tweens (a from() entrance over a drift, say), and keep no state between seeks or builds",
      }),
      t,
    },
  ];
}

/** Whether an element draws something of its own: text or box paint. */
export function paints(element: ProbedElement): boolean {
  return (
    element.paints.length > 0 ||
    element.content.some((part) => typeof part === "string" && part.trim() !== "")
  );
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    a.w > 0 && a.h > 0 && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  );
}

/**
 * The deepest mount on screen at `frame`. Windows are listed parents first,
 * depth first, so the last one that holds the frame is the deepest.
 */
function leafAt(frame: number, total: number, windows: ScreenWindow[]) {
  const window = windows.findLast((one) => one.first <= frame && frame < one.end);
  return window === undefined ? { first: 0, end: total } : window;
}
