import type { Window } from "../runtime/frames.ts";
import type { ProbedElement, Rect } from "../runtime/probe.ts";
import { finding, type Observation } from "./findings.ts";
import { differingPixels } from "./png.ts";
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
 * `windows` are the frames each clip shows, parents before children. The
 * sweep seeks the path in one call to the page, which draws none of it:
 * seeked one call at a time, each frame was drawn, a raster of the page.
 */
export function alternatePath(frame: number, frames: number, windows: Window[]): number[] {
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
 * The largest share of a frame's pixels two captures of it may differ in
 * (by more than 2 levels) while every element's box, opacity and text are
 * the same. Chromium rasters a compositor layer (`translateZ(0)`,
 * `will-change: opacity`, `backdrop-filter`, a scaled image) apart from
 * the page, and under a changing scale its edge pixels depend on the frames
 * drawn before:
 * on a board of icon rows, up to 15 pixels at 1920×1080 and 103 at
 * 3840×2160, 0.0012% of the frame. Real differences measured are 164 pixels
 * or more at 320×180, 0.28%.
 */
const RASTER_NOISE_SHARE = 0.0001;

/**
 * `nondeterministic_frame` when the two captures of sample `frame` differ,
 * with the bounding rect of the differing pixels; while no element differs,
 * a difference within `RASTER_NOISE_SHARE` is Chromium's, not the video's.
 * `forward` and `alternate` are what each view showed. The finding names what drew the
 * difference, its JSX line when all suspects share one, and the likely
 * cause, which tells the agent what to change:
 * - an element whose box, opacity or text differs between the views
 *   changed: state or a clock moved it;
 * - else the topmost element that paints over the whole rect, with those
 *   above it that paint inside it, drew the same box with other pixels: an
 *   image that covers it (a picture that differs, or was decoded or
 *   resampled otherwise), or what the probe does not compare (a colour, a
 *   sub-pixel offset or scale, a layer `will-change: transform` keeps at
 *   its first scale).
 */
export async function compareFrames(
  frame: number,
  forwardPng: Buffer,
  alternatePng: Buffer,
  forward: ProbedElement[],
  alternate: ProbedElement[],
): Promise<Observation[]> {
  const difference = await differingPixels(forwardPng, alternatePng);
  if (difference === undefined) return [];
  const { rect } = difference;
  // The probes run after the captures, so what moves on its own clock may
  // have moved out of the rect, or to the same place in both, by then.
  let suspects = differing(forward, alternate, rect);
  if (suspects.length === 0) suspects = differing(forward, alternate, undefined);
  const moved = suspects.length > 0;
  if (!moved && difference.share <= RASTER_NOISE_SHARE) return [];
  if (!moved) suspects = painters(forward, rect);
  if (
    suspects.length > 0 &&
    suspects.every((element) => element.allow.includes("nondeterministic_frame"))
  ) {
    return [];
  }
  const lines = [...new Set(suspects.map((element) => element.source))];
  const clips = [...new Set(suspects.map((element) => element.clip))];
  const where =
    lines.length === 1
      ? located(suspects[0]!)
      : clips.length === 1 && clips[0] !== undefined
        ? { clip: clips[0] }
        : {};
  const named = [
    ...new Set(
      suspects.map((element) =>
        element.source === "" ? `<${element.tag}>` : `<${element.tag}> at ${element.source}`,
      ),
    ),
  ];
  const what =
    named.length === 0
      ? "the page"
      : `${named.slice(0, 3).join(", ")}${named.length > 3 ? ", …" : ""}`;
  // A fresh page that reached the frame through earlier frames only, and one
  // that visited other frames and came back.
  const lead =
    "the frame is not a function of the frame number: two seek paths to it give different pixels";
  const cause = moved
    ? {
        message: `${lead}, and the box, opacity or text of ${what} differs between them`,
        fix: "compute everything shown from useFrame() alone: no timers, clocks or Math.random, no state kept between renders (module variables, refs, effects that set state), and no data that changes between page loads",
      }
    : // Icons drawn on a panel are not the cause: only an image that covers the rect is.
      suspects.some((element) => element.paints.includes("image") && covers(element, rect))
      ? {
          message: `${lead} inside ${what}, while every element's box, opacity and text are the same: the picture differs, from a src or drawing that changes between page loads or visits, or an image decoded or resampled otherwise`,
          fix: "give the image one src on every page load and visit and draw a canvas from useFrame() alone; export a large image near the size it is shown at",
        }
      : {
          message: `${lead} drawn by ${what}, while every element's box, opacity and text are the same: a colour, sub-pixel offset or scale that depends on the frames drawn before, or a layer under will-change: transform, which Chromium keeps at the scale it first drew it at`,
          fix: "compute colours, sizes and transforms from useFrame() alone, with no state kept between renders; remove will-change, which a rendered video does not need",
        };
  return [{ ...finding("nondeterministic_frame", { ...where, rect, ...cause }), frame }];
}

/**
 * The elements that drew pixels inside `rect`, topmost first: the topmost
 * that paints over all of it, as an image or a box does, and every element
 * above it that paints inside it; without one that covers it, every
 * element that paints inside it. Boxes count to whole pixels, so an
 * anti-aliased edge pixel belongs to its box.
 */
function painters(elements: ProbedElement[], rect: Rect): ProbedElement[] {
  const inside = elements
    .filter((element) => {
      if (!paints(element) || !element.visibility) return false;
      const hit = intersect(rounded(element.visible), rect);
      return hit.w > 0 && hit.h > 0;
    })
    .sort((a, b) => b.z - a.z);
  const cover = inside.findIndex((element) => covers(element, rect));
  return cover === -1 ? inside : inside.slice(0, cover + 1);
}

/** Whether an element's box, rounded outward to whole pixels, holds all of `rect`. */
function covers(element: ProbedElement, rect: Rect): boolean {
  const hit = intersect(rounded(element.visible), rect);
  return hit.w === rect.w && hit.h === rect.h;
}

/** Whether an element draws something of its own: text or box paint. */
function paints(element: ProbedElement): boolean {
  return (
    element.paints.length > 0 ||
    element.content.some((part) => typeof part === "string" && part.trim() !== "")
  );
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
