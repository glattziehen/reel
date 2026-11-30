import { describe, expect, test } from "vitest";
import { ease, lerp, progress, random } from "../src/lib/math.ts";
import { appear, motionScale } from "../src/lib/motion.ts";
import { fade, slide, transitionFrames, transitionStyle, wipe } from "../src/lib/transitions.ts";
import { zoom } from "../src/lib/zoom.ts";

describe("progress", () => {
  test("is 0 at or before from, 1 at or after to, linear between", () => {
    expect(progress(-5, 0, 10)).toBe(0);
    expect(progress(0, 0, 10)).toBe(0);
    expect(progress(5, 0, 10)).toBe(0.5);
    expect(progress(10, 0, 10)).toBe(1);
    expect(progress(99, 0, 10)).toBe(1);
  });

  test("steps at from when from equals to", () => {
    expect(progress(4, 5, 5)).toBe(0);
    expect(progress(5, 5, 5)).toBe(1);
  });

  test("applies the ease to the clamped progress", () => {
    expect(progress(5, 0, 10, ease.in)).toBe(0.125);
  });
});

test("lerp does not clamp, so an overshooting ease overshoots", () => {
  expect(lerp(10, 20, 0.5)).toBe(15);
  expect(lerp(10, 20, 1.1)).toBeCloseTo(21);
});

test("every ease starts at 0 and ends at 1; back and spring overshoot", () => {
  for (const [name, curve] of Object.entries(ease)) {
    expect(curve(0), name).toBeCloseTo(0, 10);
    expect(curve(1), name).toBeCloseTo(1, 10);
  }
  const samples = (curve: (p: number) => number) =>
    Array.from({ length: 101 }, (_, i) => curve(i / 100));
  expect(Math.max(...samples(ease.back))).toBeGreaterThan(1);
  expect(Math.max(...samples(ease.spring))).toBeGreaterThan(1);
  expect(Math.max(...samples(ease.inOut))).toBeLessThanOrEqual(1);
});

test("random depends only on its seed and lies in [0, 1)", () => {
  expect(random(7)).toBe(random(7));
  expect(random("dot")).toBe(random("dot"));
  expect(random(1)).not.toBe(random(2));
  expect(random(1)).not.toBe(random("1"));
  const values = Array.from({ length: 1000 }, (_, i) => random(i));
  expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...values)).toBeLessThan(1);
  // Spread over the interval, not clustered.
  expect(values.filter((value) => value < 0.5).length).toBeGreaterThan(400);
  expect(values.filter((value) => value < 0.5).length).toBeLessThan(600);
});

describe("transitions", () => {
  test("fade raises opacity over its frames, eased out, then leaves the style alone", () => {
    expect(transitionStyle(fade(10), 0)).toEqual({ opacity: 0 });
    expect(transitionStyle(fade(10), 5)).toEqual({ opacity: 0.75 });
    expect(transitionStyle(fade(10), 10)).toEqual({});
    // It rises to the clip's own opacity, so it ends without a jump.
    expect(transitionStyle(fade(10), 5, 0.5)).toEqual({ opacity: 0.375 });
    expect(transitionStyle(fade(10), 5, "50%")).toEqual({ opacity: "calc(0.75 * 50%)" });
  });

  test("slide moves in from its side, by default the right", () => {
    expect(transitionStyle(slide(4), 0)).toEqual({ translate: "100.0000% 0" });
    expect(transitionStyle(slide(4, "top"), 2)).toEqual({ translate: "0 -25.0000%" });
    expect(slide("left")).toEqual({ kind: "slide", frames: undefined, from: "left" });
  });

  test("wipe reveals from its side, by default the left", () => {
    expect(transitionStyle(wipe(4), 2)).toEqual({ clipPath: "inset(0 25.0000% 0 0)" });
    expect(transitionStyle(wipe(4, "bottom"), 2)).toEqual({ clipPath: "inset(25.0000% 0 0 0)" });
    expect(wipe("top")).toEqual({ kind: "wipe", frames: undefined, from: "top" });
  });

  test("without a length, a transition lasts 0.6 s at the video's fps", () => {
    Object.assign(motionScale, { fps: 30, short: 1080 });
    expect(transitionFrames(fade())).toBe(18);
    motionScale.fps = 60;
    expect(transitionFrames(slide())).toBe(36);
    expect(transitionFrames(wipe(5))).toBe(5);
    motionScale.fps = 30;
  });
});

describe("appear", () => {
  test("is refused before <Reel> has rendered: the fps is not known", () => {
    const saved = { ...motionScale };
    delete motionScale.fps;
    expect(() => appear(0)).toThrow(/appear\(\) was used before <Reel> rendered/);
    expect(() => transitionFrames(fade())).toThrow(/fade\(\) without a length was used before/);
    Object.assign(motionScale, saved);
  });

  test("fades in and rises 2.6% of the short side over 0.8 s, the first already a step in at frame 0", () => {
    Object.assign(motionScale, { fps: 30, short: 1080 });
    // Order 0 starts 6 frames (0.2 s) before frame 0: a quarter of its 24 frames.
    expect(appear(0)).toEqual({ opacity: 0.4375, translate: "0 15.79px" });
    expect(appear(18)).toEqual({ opacity: 1, translate: "0 0.00px" });
    expect(appear(100)).toEqual({ opacity: 1, translate: "0 0.00px" });
  });

  test("each sibling starts 0.2 s after the one before, in seconds whatever the fps", () => {
    Object.assign(motionScale, { fps: 30, short: 1080 });
    expect(appear(0, 1).opacity).toBe(0);
    expect(appear(6, 2).opacity).toBe(0);
    expect(appear(12, 2).opacity).toBeGreaterThan(0);
    const at30 = appear(15, 1);
    Object.assign(motionScale, { fps: 60, short: 2160 });
    const at60 = appear(30, 1);
    expect(at60.opacity).toBeCloseTo(at30.opacity as number);
    // Twice the short side, twice the travel.
    expect([at30.translate, at60.translate]).toEqual(["0 3.95px", "0 7.90px"]);
    Object.assign(motionScale, { fps: 30, short: 1080 });
  });
});

test("zoom is an object-view-box from the whole frame to the region, without the source's size", () => {
  expect(zoom([600, 240, 1280, 720])).toBe("xywh(600px 240px 1280px 720px)");
  expect(zoom([600, 240, 1280, 720], 0)).toBe("xywh(0px 0px calc(100% + 0px) calc(100% + 0px))");
  expect(zoom([600, 240, 1280, 720], 0.5)).toBe(
    "xywh(300px 120px calc(50% + 640px) calc(50% + 360px))",
  );
});
