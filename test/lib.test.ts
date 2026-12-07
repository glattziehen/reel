import { describe, expect, test } from "vitest";
import { caption } from "../src/lib/caption.ts";
import { cue } from "../src/lib/cue.ts";
import { ease, lerp, progress, random } from "../src/lib/math.ts";
import { appear, motionScale } from "../src/lib/motion.ts";
import { fade, slide, transitionFrames, transitionStyle, wipe } from "../src/lib/transitions.ts";
import { TimelineError } from "../src/lib/timeline.ts";
import { zoom } from "../src/lib/zoom.ts";
import voice from "./fixtures/captions/src/voice.json";
import first from "./fixtures/voice-cues/src/voice/01.json";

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

describe("caption", () => {
  /** Every caption shown, in order, by walking the frames. */
  function shown(words: { text: string; f0: number; f1: number }[], chars?: number) {
    const line = { fps: 30, words };
    const seen = new Map<number, NonNullable<ReturnType<typeof caption>>>();
    for (let frame = -10; frame < 600; frame++) {
      const one = caption(line, frame, chars);
      if (one !== null) seen.set(one.start, one);
    }
    return [...seen.values()];
  }

  test("shows every word once, in captions within chars that last as long as line_too_brief asks", () => {
    // Words of a real transcript (whisper.cpp's jfk.wav), timed at 30 fps by `reel audio`.
    const captions = shown(voice.words);

    expect(captions.flatMap((one) => one.words)).toEqual(voice.words.map((word) => word.text));
    expect(captions.map((one) => one.words.join(" "))).toEqual([
      "And so my fellow Americans ask",
      "not what your country can do for",
      "you ask what you can do for your",
      "country.",
    ]);
    for (const one of captions) {
      expect(one.words.join(" ").length).toBeLessThanOrEqual(32);
      expect(one.end - one.start).toBeGreaterThanOrEqual((0.5 + 0.3 * one.words.length) * 30);
    }
  });

  test("the active word is the one being spoken, or the last one spoken while the voice pauses", () => {
    // "not" is spoken on frames 120–162.
    expect(caption(voice, 125)).toMatchObject({
      words: ["not", "what", "your", "country", "can", "do", "for"],
      active: 0,
    });
    expect(caption(voice, 165)?.active).toBe(1);
    expect(caption(voice, -1)).toBeNull();
    const paused = [
      { text: "Wait", f0: 0, f1: 20 },
      { text: "for", f0: 28, f1: 38 },
      { text: "it", f0: 38, f1: 50 },
    ];
    expect(caption({ fps: 30, words: paused }, 24)).toMatchObject({
      words: ["Wait", "for", "it"],
      active: 0,
    });
  });

  test("ends a readable caption at a clause's end or a pause, and lingers half a second into silence", () => {
    const words = [
      { text: "First", f0: 0, f1: 15 },
      { text: "things", f0: 15, f1: 30 },
      { text: "first.", f0: 30, f1: 50 },
      { text: "Then", f0: 60, f1: 70 },
      { text: "the", f0: 70, f1: 75 },
      { text: "rest", f0: 75, f1: 90 },
      { text: "later", f0: 200, f1: 210 },
    ];
    expect(shown(words).map((one) => [one.words.join(" "), one.start, one.end])).toEqual([
      ["First things first.", 0, 60],
      ["Then the rest", 60, 105],
      ["later", 200, 225],
    ]);
  });

  test("words starting on the same frame share a caption past chars, so none shows before it starts", () => {
    const first = [
      { text: "Internationalisation", f0: 0, f1: 20 },
      { text: "accessibility", f0: 0, f1: 40 },
      { text: "matter.", f0: 40, f1: 60 },
    ];
    expect(shown(first, 20).map((one) => one.words)).toEqual([
      ["Internationalisation", "accessibility"],
      ["matter."],
    ]);
    const later = [
      { text: "a", f0: 0, f1: 30 },
      { text: "b", f0: 30, f1: 40 },
      { text: "c", f0: 30, f1: 60 },
    ];
    expect(shown(later, 3).map((one) => one.words)).toEqual([["a", "b", "c"]]);
  });

  test("words are counted for read time as line_too_brief counts them", () => {
    // One timestamped entry, five words to a reader: 0.5 s + 5 × 0.3 s.
    const one = caption(
      { fps: 30, words: [{ text: "one-two-three-four-five", f0: 0, f1: 10 }] },
      0,
    );
    expect(one?.end).toBe(60);
  });

  test("a word longer than chars is a caption of its own", () => {
    const words = [
      { text: "Supercalifragilistic", f0: 0, f1: 60 },
      { text: "yes", f0: 60, f1: 90 },
    ];
    expect(shown(words, 8).map((one) => one.words)).toEqual([["Supercalifragilistic"], ["yes"]]);
  });
});

describe("cue", () => {
  // "Every video starts with one frame. Here is how to make the next one count.", from whisper.cpp.
  test("is the frame a word starts on, ignoring case and punctuation", () => {
    expect(cue(first, "every")).toBe(2);
    expect(cue(first, "FRAME")).toBe(45);
    expect(cue(first, "count!")).toBe(109);
  });

  test("finds a phrase where its words are spoken in order, and the nth time", () => {
    expect(cue(first, "one")).toBe(38);
    expect(cue(first, "one", 2)).toBe(105);
    expect(cue(first, "next one")).toBe(96);
    expect(cue(first, "frame here")).toBe(45);
  });

  test("finds a word in a timestamp that holds several", () => {
    const line = {
      fps: 30,
      words: [
        { text: "Push-to-talk", f0: 10 },
        { text: "works.", f0: 30 },
      ],
    };
    expect(cue(line, "talk")).toBe(10);
    expect(cue(line, "push to talk works")).toBe(10);
  });

  test("keeps a combining mark that does not compose inside its word", () => {
    // Devanagari "हिंदी": its vowel signs are combining marks with no precomposed form.
    const line = {
      fps: 30,
      words: [
        { text: "हिंदी", f0: 12 },
        { text: "बोलो", f0: 30 },
      ],
    };
    expect(cue(line, "हिंदी")).toBe(12);
    expect(() => cue(line, "ह")).toThrow(TimelineError);
  });

  test("throws timeline_invalid's error, quoting the line, for a phrase it does not say", () => {
    expect(() => cue(first, "last one")).toThrow(
      'cue("last one"): the line does not say it; it says "Every video starts with one frame. Here is how to make the next one count."',
    );
    expect(() => cue(first, "one", 3)).toThrow('cue("one", 3): the line says it 2 times');
    expect(() => cue(first, "every", 2)).toThrow('cue("every", 2): the line says it once');
    expect(() => cue(first, "...")).toThrow(TimelineError);
    expect(() => cue(first, "one", 0)).toThrow(TimelineError);
  });

  test("throws for a line transcribed without whisper.cpp, which has no words", () => {
    const { words: _, ...untimed } = first;
    expect(() => cue(untimed, "one")).toThrow('cue("one"): the line has no words to cue');
  });
});
