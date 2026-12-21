import { expect, test } from "vitest";
import { audioTracks, gainAt, sourceAt } from "../src/media/clips.ts";
import type { VideoInfo } from "../src/browser/session.ts";

// The looping fragment and gain envelope of test/fixtures/preview-sound.
const sound: VideoInfo = {
  width: 320,
  height: 180,
  fps: 30,
  frames: 90,
  clips: [{ id: "0", parentId: null, start: 0, frames: 90, overlap: 0 }],
  media: [
    {
      clip: "0",
      kind: "audio",
      src: "tone.wav",
      offset: 0.05,
      speed: 1,
      hold: false,
      loop: true,
      audio: true,
      volume: [
        { frame: 0, gain: 1 },
        { frame: 90, gain: 0.1 },
      ],
    },
  ],
};

test("a range starts partway through both the volume ramp and the loop", () => {
  const [track] = audioTracks(sound, { first: 45, end: 80 });
  expect(track).toMatchObject({ start: 0, from: 1.55, duration: 35 / 30 });
  expect(gainAt(track!, 0)).toBeCloseTo(0.55);
  expect(sourceAt(track!, 0, 1)).toBeCloseTo(0.6);
  expect(sourceAt(track!, 0.4, 1)).toBeCloseTo(0.05);
});

test("a faster fragment ends early unless it loops", () => {
  const media = { ...sound.media[0]!, speed: 2, end: 1.05, loop: false };
  const span = { first: 0, end: 90 };
  const [track] = audioTracks({ ...sound, media: [media] }, span);
  expect(track!.duration).toBe(0.5);
  expect(audioTracks({ ...sound, media: [media] }, { first: 15, end: 90 })).toEqual([]);
  const [loop] = audioTracks({ ...sound, media: [{ ...media, loop: true }] }, span);
  expect(loop!.duration).toBe(3);
  expect(sourceAt(loop!, 0.5, 2)).toBeCloseTo(0.05);
});
