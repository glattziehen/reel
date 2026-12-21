import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { beatErrors, drums, pathWith, writeWav } from "./audio.ts";
import { reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

test("reel audio analyses a three-minute MP3 in under 3 s", async () => {
  const dir = await tempDir("audio-speed");
  const wav = join(dir, "drums-128.wav");
  const mp3 = join(dir, "drums-128.mp3");
  const { samples, beats } = drums(128, 180);
  await writeWav(wav, samples);
  await run("ffmpeg", ["-v", "error", "-y", "-i", wav, "-b:a", "192k", mp3]);
  // FFmpeg but no whisper-cli, so the time does not depend on the machine.
  const env = { PATH: await pathWith(["ffmpeg"]) };

  const started = performance.now();
  const { stdout } = await reelWith({ env }, "audio", mp3, "--json");
  const seconds = (performance.now() - started) / 1000;

  console.log(`reel audio on a 3-minute MP3: ${seconds.toFixed(2)} s, CLI start included`);
  expect(seconds).toBeLessThan(3);
  const { beats: found } = JSON.parse(stdout) as { beats: number[] };
  expect(found).toHaveLength(beats.length);
  expect(Math.max(...beatErrors(beats, found))).toBeLessThan(0.01);
});
