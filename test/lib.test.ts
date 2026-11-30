import { describe, expect, test } from "vitest";
import { ease, lerp, progress, random } from "../src/lib/math.ts";
import { fade, slide, transitionStyle, wipe } from "../src/lib/transitions.ts";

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
  test("fade raises opacity over its frames, then leaves the style alone", () => {
    expect(transitionStyle(fade(10), 0)).toEqual({ opacity: 0 });
    expect(transitionStyle(fade(10), 5)).toEqual({ opacity: 0.5 });
    expect(transitionStyle(fade(10), 10)).toEqual({});
    // It rises to the clip's own opacity, so it ends without a jump.
    expect(transitionStyle(fade(10), 5, 0.5)).toEqual({ opacity: 0.25 });
    expect(transitionStyle(fade(10), 5, "50%")).toEqual({ opacity: "calc(0.5 * 50%)" });
  });

  test("slide moves in from its side, by default the right", () => {
    expect(transitionStyle(slide(4), 0)).toEqual({ translate: "100.0000% 0" });
    expect(transitionStyle(slide(4, "top"), 2)).toEqual({ translate: "0 -50.0000%" });
  });

  test("wipe reveals from its side, by default the left", () => {
    expect(transitionStyle(wipe(4), 1)).toEqual({ clipPath: "inset(0 75.0000% 0 0)" });
    expect(transitionStyle(wipe(4, "bottom"), 1)).toEqual({ clipPath: "inset(75.0000% 0 0 0)" });
  });
});
