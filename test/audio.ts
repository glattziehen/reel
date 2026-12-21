import { existsSync } from "node:fs";
import { symlink, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { tempDir } from "./temp.ts";

export const RATE = 44100;

export type ClickTrack = {
  bpm: number;
  seconds: number;
  /** Time of the first click. */
  offset?: number;
  /** Amplitude per beat within a bar, cycled; default all 0.5. */
  accents?: number[];
  /** Adds a sustained sine of this frequency under the clicks. */
  tone?: number;
};

/** Exact times of every click in a track. */
export function clickTimes({ bpm, seconds, offset = 0 }: ClickTrack): number[] {
  const times: number[] = [];
  for (let k = 0; offset + (k * 60) / bpm < seconds - 0.05; k++)
    times.push(offset + (k * 60) / bpm);
  return times;
}

/** Mono samples of a click track: a 2 kHz burst decaying over a few ms per beat. */
export function clickTrack(track: ClickTrack): Float32Array {
  const samples = new Float32Array(Math.round(track.seconds * RATE));
  if (track.tone !== undefined) {
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.3 * Math.sin((2 * Math.PI * track.tone * i) / RATE);
    }
  }
  const accents = track.accents ?? [0.5];
  clickTimes(track).forEach((time, beat) => {
    const start = Math.round(time * RATE);
    const amplitude = accents[beat % accents.length]!;
    for (let i = 0; i < 0.03 * RATE && start + i < samples.length; i++) {
      samples[start + i]! +=
        amplitude * Math.sin((2 * Math.PI * 2000 * i) / RATE) * Math.exp(-i / (0.004 * RATE));
    }
  });
  return samples;
}

/** Writes mono float samples as a 16-bit PCM WAV file. */
export async function writeWav(path: string, samples: Float32Array): Promise<void> {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), i * 2);
  });
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  await writeFile(path, Buffer.concat([header, data]));
}

/** For each true time, the distance to the nearest detected time. */
export function beatErrors(truth: number[], detected: number[]): number[] {
  return truth.map((time) => Math.min(...detected.map((beat) => Math.abs(beat - time))));
}

/**
 * A directory to use as the whole `PATH`: links to the named real tools,
 * plus executable shell scripts given as `{ name: body }`.
 */
export async function pathWith(
  tools: string[],
  scripts: Record<string, string> = {},
): Promise<string> {
  const dir = await tempDir("path");
  for (const tool of tools) {
    const found = (process.env.PATH ?? "")
      .split(delimiter)
      .map((entry) => join(entry, tool))
      .find((candidate) => existsSync(candidate));
    if (found === undefined) throw new Error(`${tool} is not on PATH`);
    await symlink(found, join(dir, tool));
  }
  for (const [name, body] of Object.entries(scripts)) {
    await writeFile(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  return dir;
}

/**
 * Kick on beats 1 and 3, snare on 2 and 4, a quieter hi-hat on every eighth
 * note, over a chord pad; first beat at 0.5 s. Returns the true beat times.
 */
export function drums(bpm: number, seconds: number): { samples: Float32Array; beats: number[] } {
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const samples = new Float32Array(seconds * RATE);
  const beat = 60 / bpm;
  const chords = [220, 246.9, 196, 174.6];
  for (let i = 0; i < samples.length; i++) {
    const t = i / RATE;
    const bar = t / (4 * beat);
    const f = chords[Math.floor(bar) % 4]!;
    const swell = Math.min(1, ((bar % 1) * 4 * beat) / 0.3);
    samples[i] =
      0.08 * swell * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(3 * Math.PI * f * t));
  }
  const add = (time: number, length: number, sound: (i: number) => number) => {
    const start = Math.round(time * RATE);
    for (let i = 0; i < length * RATE && start + i < samples.length; i++)
      samples[start + i]! += sound(i);
  };
  const beats = clickTimes({ bpm, seconds, offset: 0.5 });
  beats.forEach((time, k) => {
    if (k % 2 === 0) {
      add(
        time,
        0.3,
        (i) =>
          0.6 *
          Math.sin((2 * Math.PI * (50 + 100 * Math.exp(-i / 2000)) * i) / RATE) *
          Math.exp(-i / 6000),
      );
    } else {
      add(time, 0.2, (i) => 0.35 * noise() * Math.exp(-i / 3000));
    }
    for (const hat of [time, time + beat / 2])
      add(hat, 0.05, (i) => 0.15 * noise() * Math.exp(-i / 400));
  });
  return { samples, beats };
}
