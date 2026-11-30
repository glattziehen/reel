import type { FrameSpan } from "../render/encode.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import { finding, type Observation } from "./findings.ts";
import { differingRect } from "./png.ts";
import { intersect, located, places, rounded } from "./text.ts";

/**
 * The frames the alternate view seeks before it captures sample `frame`
 * again. The sweep compares that capture with the forward view's, which
 * reached `frame` from a fresh page through earlier samples only, as
 * `render` does. In order:
 * - the frame just before, so state latched on an unsampled neighbour shows;
 * - `frame` itself, so the capture is a second visit, not a first;
 * - a frame before the clip on screen at `frame` (the frame before its
 *   first, or frame 0), so the page has played through earlier frames;
 * - a frame after it (the frame after its last, or the last frame), so the
 *   page comes back to `frame` backwards and, when another clip follows,
 *   from inside that clip, which hides this one and shows it again.
 * `windows` are the frames each clip shows, parents before children. Seeks
 * without a capture are cheap: a millisecond or less each.
 */
export function alternatePath(frame: number, frames: number, windows: FrameSpan[]): number[] {
  // Windows are listed parents first, in document order: the last that holds the frame is the deepest.
  const leaf = windows.findLast((one) => one.first <= frame && frame < one.end) ?? {
    first: 0,
    end: frames,
  };
  const path = [frame - 1, frame, leaf.first > 0 ? leaf.first - 1 : 0];
  const later = leaf.end < frames ? leaf.end : frames - 1;
  if (later > frame) path.push(later);
  return path.filter((n, i) => n >= 0 && n !== path[i - 1]);
}

/**
 * `nondeterministic_frame` when the two captures of sample `frame` differ,
 * with the bounding rect of the differing pixels. `forward` and
 * `alternate` are what each view showed: an element whose box, opacity or
 * text differs between them, inside the rect, is what changed, and the
 * finding names its JSX line when all such elements share one.
 */
export function compareFrames(
  frame: number,
  forwardPng: Buffer,
  alternatePng: Buffer,
  forward: ProbedElement[],
  alternate: ProbedElement[],
): Observation[] {
  const rect = differingRect(forwardPng, alternatePng);
  if (rect === undefined) return [];
  // The probes run after the captures, so what moves on its own clock may
  // have moved out of the rect, or to the same place in both, by then. The
  // suspects are the elements that differ inside the rect, else anywhere,
  // else those that paint inside it without covering all of it (a
  // background that does is behind the change, not its cause).
  let suspects = differing(forward, alternate, rect);
  if (suspects.length === 0) suspects = differing(forward, alternate, undefined);
  if (suspects.length === 0) {
    suspects = [...forward, ...alternate].filter(
      (element) => paints(element) && partly(element, rect),
    );
  }
  const lines = [...new Set(suspects.map((element) => element.source))];
  const clips = [...new Set(suspects.map((element) => element.clip))];
  const where =
    lines.length === 1
      ? located(suspects[0]!)
      : clips.length === 1 && clips[0] !== undefined
        ? { clip: clips[0] }
        : {};
  const named =
    lines.length === 0
      ? ""
      : ` (it differs at ${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`;
  return [
    {
      ...finding("nondeterministic_frame", {
        ...where,
        rect,
        message: `the frame is not a function of the frame number: a fresh page that reached it through earlier frames only and one that visited other frames and came back give different pixels${named}`,
        fix: "compute everything shown from useFrame() alone: no timers, clocks or Math.random, no state kept between renders (module variables, refs, effects that set state), and no data that changes between page loads",
      }),
      frame,
    },
  ];
}

/** Whether an element draws something of its own: text or box paint. */
function paints(element: ProbedElement): boolean {
  return (
    element.paints.length > 0 ||
    element.content.some((part) => typeof part === "string" && part.trim() !== "")
  );
}

/** Whether `element` shows inside `rect` without covering all of it. */
function partly(element: ProbedElement, rect: Rect): boolean {
  const hit = intersect(element.visible, rect);
  return hit.w > 0 && hit.h > 0 && (hit.w < rect.w || hit.h < rect.h);
}

/**
 * The elements inside `rect` (anywhere, without one) whose state differs between the two views,
 * matched by JSX line and their index among that line's elements; an
 * element only one view has counts too. An element inside another that
 * differs is left out: the outer one moved it.
 */
function differing(
  forward: ProbedElement[],
  alternate: ProbedElement[],
  rect: Rect | undefined,
): ProbedElement[] {
  const state = (element: ProbedElement) =>
    JSON.stringify([
      rounded(element.visible),
      Math.round(element.opacity * 1000),
      element.content.filter((part) => typeof part === "string"),
      element.visibility,
      element.filter,
    ]);
  const inside = (element: ProbedElement | undefined) => {
    if (element === undefined) return false;
    if (rect === undefined) return true;
    const hit = intersect(element.visible, rect);
    return hit.w > 0 && hit.h > 0;
  };
  const one = places(forward);
  const two = new Map(places(alternate).map((place, i) => [place, alternate[i]!]));
  const found = new Set<number>();
  forward.forEach((element, i) => {
    const other = two.get(one[i]!);
    two.delete(one[i]!);
    if (!inside(element) && !inside(other)) return;
    if (other === undefined || state(other) !== state(element)) found.add(i);
  });
  const outermost = [...found]
    .filter((i) => {
      for (let at = forward[i]!.parent; at !== null; at = forward[at]!.parent) {
        if (found.has(at)) return false;
      }
      return true;
    })
    .map((i) => forward[i]!);
  // Elements only the alternate view has.
  return [...outermost, ...[...two.values()].filter(inside)];
}
