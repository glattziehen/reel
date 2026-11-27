// A module's `expect` export, evaluated on the sweep's samples. The type is
// the one `reel init` writes to `.reel/types.d.ts`, so authors and the check
// read one definition. The rules are in the plan (Checks: Motion assertions
// live in `scene.js`).
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../../templates/reel/types.d.ts" />

import type { ModuleInfo } from "../runtime/index.ts";
import type { Rect } from "../runtime/probe.ts";
import type { FrameCheck, FrameRecord } from "./check.ts";
import { finding, type Finding, type Observation } from "./findings.ts";
import type { CheckContext } from "./layout.ts";
import { frameAt, visibleWindows } from "./sample.ts";
import { fileOf, px, READABLE_OPACITY } from "./text.ts";

export type Assertion = reel.Assertion;

/** A mount and the assertions its `scene.js` exports. */
export type Asserted = { mount: ModuleInfo; assertions: Assertion[] };

/** What one selector names at one sample. */
type Measure =
  | { count: number }
  | { count: 1; shown: boolean; rendered: boolean; opacity: number; rect: Rect; state: string };

/** Per mount id, per selector. */
export type AssertionData = Record<string, Record<string, Measure>>;

/**
 * Reads every mount's `expect`. An export that is not an array of
 * assertions is `scene_export_invalid` in its `scene.js`, once per module;
 * the valid entries are still checked.
 */
export function readAssertions(modules: ModuleInfo[]): {
  asserted: Asserted[];
  findings: Finding[];
} {
  const asserted: Asserted[] = [];
  const findings = new Map<string, Finding>();
  for (const mount of modules) {
    if (mount.expect === undefined) continue;
    const file = fileOf(mount.id, modules, "scene.js");
    const list = Array.isArray(mount.expect) ? mount.expect : undefined;
    const assertions: Assertion[] = [];
    const bad: string[] = [];
    (list ?? []).forEach((entry: unknown, index) => {
      const assertion = toAssertion(entry);
      if (assertion === undefined)
        bad.push(`expect[${index}] is ${JSON.stringify(entry) ?? String(entry)}`);
      else assertions.push(assertion);
    });
    if (list === undefined || bad.length > 0) {
      findings.set(
        file,
        finding("scene_export_invalid", {
          file,
          message:
            list === undefined
              ? `expect must be an array of assertions, got ${JSON.stringify(mount.expect) ?? String(mount.expect)}`
              : `${bad.join("; ")}: not an assertion`,
          fix: 'write each entry as one of { appearsBy: "<selector>", at: <s> }, { before: ["<selector>", "<selector>"] }, { staysInFrame: "<selector>" }, { keepsMoving: "<selector>", maxStatic: <s> }',
        }),
      );
    }
    if (assertions.length > 0) asserted.push({ mount, assertions });
  }
  return { asserted, findings: [...findings.values()] };
}

function toAssertion(entry: unknown): Assertion | undefined {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
  const value = entry as Record<string, unknown>;
  const keys = Object.keys(value).sort().join(",");
  const selector = (one: unknown): one is string => typeof one === "string" && one.trim() !== "";
  const seconds = (one: unknown): one is number =>
    typeof one === "number" && Number.isFinite(one) && one >= 0;
  if (keys === "appearsBy,at" && selector(value.appearsBy) && seconds(value.at)) {
    return { appearsBy: value.appearsBy, at: value.at };
  }
  if (keys === "before" && Array.isArray(value.before) && value.before.length === 2) {
    const [first, second] = value.before as unknown[];
    if (selector(first) && selector(second)) return { before: [first, second] };
  }
  if (keys === "staysInFrame" && selector(value.staysInFrame)) {
    return { staysInFrame: value.staysInFrame };
  }
  if (keys === "keepsMoving,maxStatic" && selector(value.keepsMoving) && seconds(value.maxStatic)) {
    return { keepsMoving: value.keepsMoving, maxStatic: value.maxStatic };
  }
  return undefined;
}

/**
 * The times `appearsBy` names, in the checked module's time, so the grid
 * holds a sample exactly there: on a 0.25 s grid, `at: 1.2` would otherwise
 * be judged at 1 s or 1.25 s, and either can be wrong.
 */
export function assertionTimes(asserted: Asserted[]): number[] {
  return asserted.flatMap(({ mount, assertions }) =>
    assertions.flatMap((assertion) =>
      "appearsBy" in assertion && assertion.at < mount.duration ? [mount.start + assertion.at] : [],
    ),
  );
}

function selectorsOf(assertion: Assertion): string[] {
  if ("appearsBy" in assertion) return [assertion.appearsBy];
  if ("before" in assertion) return assertion.before;
  if ("staysInFrame" in assertion) return [assertion.staysInFrame];
  return [assertion.keepsMoving];
}

export function assertionCheck(
  context: CheckContext,
  asserted: Asserted[],
): FrameCheck<AssertionData> {
  const windows = new Map(
    visibleWindows(context.modules, context.fps, context.total).map((window) => [
      window.module.id,
      window,
    ]),
  );
  const onScreen = (id: string, t: number) => {
    const window = windows.get(id);
    const frame = Math.round(t * context.fps);
    return window !== undefined && window.first <= frame && frame < window.end;
  };
  const canvas = { x: 0, y: 0, w: context.width, h: context.height };
  return {
    name: "expect",
    async frame(frame) {
      const items = asserted
        .filter(({ mount }) => onScreen(mount.id, frame.t))
        .map(({ mount, assertions }) => ({
          id: mount.id,
          selectors: [...new Set(assertions.flatMap(selectorsOf))],
        }));
      if (items.length === 0) return { data: {} };
      const measured = await frame.view.evaluate(
        measure,
        { items, canvas, readable: READABLE_OPACITY },
        frame.signal,
      );
      return { data: measured };
    },
    sequence(frames) {
      return asserted.flatMap(({ mount, assertions }) => {
        const own = frames.filter((frame) => onScreen(mount.id, frame.t));
        const file = fileOf(mount.id, context.modules, "scene.js");
        const at = (frame: FrameRecord<AssertionData>, selector: string) =>
          frame.data?.[mount.id]?.[selector];
        const observations: Observation[] = [];
        const invalid = new Set<string>();
        for (const frame of own) {
          for (const selector of new Set(assertions.flatMap(selectorsOf))) {
            const found = at(frame, selector);
            if (found === undefined || found.count === 1 || invalid.has(`${frame.t} ${selector}`))
              continue;
            invalid.add(`${frame.t} ${selector}`);
            observations.push({
              ...finding("expect_selector_invalid", {
                file,
                selector,
                message:
                  found.count < 0
                    ? `expect selector ${selector} is not a valid CSS selector`
                    : `expect selector ${selector} matches ${found.count} elements in the module; it must match exactly one`,
                fix:
                  found.count < 0
                    ? "fix the selector's syntax"
                    : found.count === 0
                      ? "point it at an element that exists in the module's scene.html, or give that element the id or class"
                      : "make it name one element, for example with an id",
              }),
              t: frame.t,
              place: mount.id,
            });
          }
        }
        const measure = (frame: FrameRecord<AssertionData>, selector: string) => {
          const found = at(frame, selector);
          return found !== undefined && "state" in found ? found : undefined;
        };
        const fail = (
          t: number,
          selector: string,
          assertion: Assertion,
          message: string,
          fix: string,
        ) =>
          observations.push({
            ...finding("expect_failed", {
              file,
              selector,
              message: `${JSON.stringify(assertion)}: ${message}`,
              fix,
            }),
            t,
            // Each mount's and each assertion's failures merge on their own.
            place: `${mount.id} ${assertions.indexOf(assertion)}`,
          });
        for (const assertion of assertions) {
          if ("appearsBy" in assertion) {
            const selector = assertion.appearsBy;
            if (assertion.at >= mount.duration) {
              const first = own[0];
              if (first !== undefined) {
                fail(
                  first.t,
                  selector,
                  assertion,
                  `at ${px(assertion.at)} s lies after the module's end at ${px(mount.duration)} s`,
                  `set at to a time before ${px(mount.duration)} s`,
                );
              }
              continue;
            }
            const t = frameAt(mount.start + assertion.at, context.fps) / context.fps;
            const frame = own.find((one) => Math.abs(one.t - t) < 1e-9);
            const found = frame === undefined ? undefined : measure(frame, selector);
            if (frame === undefined || found === undefined || found.shown) continue;
            fail(
              frame.t,
              selector,
              assertion,
              `${selector} is not visible at ${px(assertion.at)} s (${found.rendered ? `opacity ${found.opacity.toFixed(2)}` : "not rendered"}; visible means opacity ≥ 0.5 and on the canvas)`,
              `make ${selector} appear earlier (start its entrance before ${px(assertion.at)} s and reach opacity 0.5 by then), or change at if the timing moved on purpose`,
            );
          } else if ("before" in assertion) {
            const [first, second] = assertion.before;
            const index = (selector: string) =>
              own.findIndex((frame) => measure(frame, selector)?.shown === true);
            const a = index(first);
            const b = index(second);
            // A selector that names no single element is reported as such, not judged.
            if (own.some((frame) => !measure(frame, first) || !measure(frame, second))) continue;
            const appears = (i: number) =>
              i < 0 ? "never appears" : `first appears at ${px(own[i]!.t)} s`;
            let ok = a >= 0 && b >= 0 && a < b;
            if (a >= 0 && a === b) {
              ok = measure(own[a]!, first)!.opacity > measure(own[b]!, second)!.opacity;
            }
            if (ok || own.length === 0) continue;
            const t = own[b >= 0 ? b : a >= 0 ? a : own.length - 1]!.t;
            fail(
              t,
              second,
              assertion,
              `${first} ${appears(a)}, ${second} ${appears(b)}`,
              `make ${first} appear before ${second}: start its entrance earlier, or ${second}'s later`,
            );
          } else if ("staysInFrame" in assertion) {
            const selector = assertion.staysInFrame;
            for (const frame of own) {
              const found = measure(frame, selector);
              if (found === undefined || !found.rendered || found.opacity < 0.01) continue;
              const out = outside(found.rect, canvas);
              if (out <= 0.5) continue;
              fail(
                frame.t,
                selector,
                assertion,
                `${selector} reaches ${px(out)} px outside the canvas`,
                `keep ${selector} inside the ${canvas.w}×${canvas.h} canvas at every moment, or make it invisible while it is outside`,
              );
            }
          } else {
            const selector = assertion.keepsMoving;
            let run: FrameRecord<AssertionData>[] = [];
            const close = () => {
              const t0 = run[0]?.t ?? 0;
              const t1 = run.at(-1)?.t ?? 0;
              if (run.length > 1 && t1 - t0 > assertion.maxStatic + 1e-9) {
                for (const frame of run) {
                  fail(
                    frame.t,
                    selector,
                    assertion,
                    `${selector} stands still for ${px(t1 - t0)} s (${px(t0)}–${px(t1)} s), longer than ${px(assertion.maxStatic)} s`,
                    `keep ${selector} moving through that stretch (a slow drift, scale or rotation), or raise maxStatic`,
                  );
                }
              }
              run = [];
            };
            for (const frame of own) {
              const found = measure(frame, selector);
              if (found === undefined) {
                close();
                continue;
              }
              if (run.length > 0 && measure(run[0]!, selector)!.state !== found.state) close();
              run.push(frame);
            }
            close();
          }
        }
        return observations;
      });
    },
  };
}

function outside(rect: Rect, canvas: Rect): number {
  return Math.max(
    0,
    canvas.x - rect.x,
    canvas.y - rect.y,
    rect.x + rect.w - (canvas.x + canvas.w),
    rect.y + rect.h - (canvas.y + canvas.h),
  );
}

/**
 * Runs in the page: what each selector names in its mount. Visible means
 * rendered (no `display: none` or `visibility: hidden` on the way up),
 * composited opacity at least `READABLE_OPACITY`, and some part on the
 * canvas. `state` is the element's rect, opacity and transform, rounded:
 * equal states mean it did not move.
 */
function measure(arg: {
  items: { id: string; selectors: string[] }[];
  canvas: Rect;
  readable: number;
}): AssertionData {
  const reel = window.__reel!;
  const stage = document.getElementById("reel-stage")!.getBoundingClientRect();
  const result: AssertionData = {};
  for (const { id, selectors } of arg.items) {
    const own: Record<string, Measure> = {};
    for (const selector of selectors) {
      let found: Element[];
      try {
        found = reel.resolve(id, selector);
      } catch {
        own[selector] = { count: -1 };
        continue;
      }
      if (found.length !== 1) {
        own[selector] = { count: found.length };
        continue;
      }
      const element = found[0]!;
      let opacity = 1;
      for (let at: Element | null = element; at !== null;) {
        opacity *= Number(getComputedStyle(at).opacity);
        const root = at.getRootNode();
        at = at.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
      }
      const rendered = element.checkVisibility({ visibilityProperty: true });
      const box = element.getBoundingClientRect();
      const rect = { x: box.x - stage.x, y: box.y - stage.y, w: box.width, h: box.height };
      const onCanvas =
        rect.w > 0 &&
        rect.h > 0 &&
        rect.x < arg.canvas.w &&
        rect.y < arg.canvas.h &&
        rect.x + rect.w > 0 &&
        rect.y + rect.h > 0;
      own[selector] = {
        count: 1,
        rendered,
        opacity,
        rect,
        shown: rendered && opacity >= arg.readable && onCanvas,
        state: JSON.stringify([
          Math.round(rect.x),
          Math.round(rect.y),
          Math.round(rect.w),
          Math.round(rect.h),
          Math.round(opacity * 100),
          ...(() => {
            const style = getComputedStyle(element);
            // The individual transform properties compose with `transform`, not into it.
            return [style.transform, style.rotate, style.scale, style.translate];
          })(),
        ]),
      };
    }
    result[id] = own;
  }
  return result;
}
