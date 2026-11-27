import { existsSync } from "node:fs";
import { mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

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
  const dir = await mkdtemp(join(tmpdir(), "reel-path-"));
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
