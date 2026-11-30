import { spawn } from "node:child_process";
import { decodeMono } from "./decode.ts";

export type Level = {
  /** Length of the audio in seconds, to the millisecond. */
  duration: number;
  /** Length and peak time from the sample count, unrounded, for counting frames. */
  exact: { duration: number; peak?: number };
  /** The loudest sample: where a one-shot effect hits. Absent for silence. */
  peak?: { t: number; db: number };
  /** Integrated loudness in LUFS (EBU R 128). Absent for silence. */
  loudness?: number;
};

const RATE = 48000;
/** The loudness meter needs a few of its 0.4 s windows to give a value. */
const METER_SECONDS = 3;

/** Duration, peak and loudness of the first audio stream of `file`. */
export async function analyseLevel(file: string): Promise<Level> {
  const samples = await decodeMono(file, RATE);
  const duration = round(samples.length / RATE, 1000);
  let peak = 0;
  let at = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = Math.abs(samples[i]!);
    if (value > peak) {
      peak = value;
      at = i;
    }
  }
  if (peak === 0) return { duration, exact: { duration: samples.length / RATE } };
  const loudness = await integratedLoudness(file, duration);
  return {
    duration,
    exact: { duration: samples.length / RATE, peak: at / RATE },
    peak: { t: round(at / RATE, 1000), db: round(20 * Math.log10(peak), 10) },
    ...(loudness === undefined ? {} : { loudness }),
  };
}

/**
 * FFmpeg's EBU R 128 meter. A clip shorter than the meter's windows is played
 * several times in a row, which leaves its loudness unchanged and gives the
 * meter enough to measure; otherwise a click reads as silence.
 */
function integratedLoudness(file: string, duration: number): Promise<number | undefined> {
  const repeats = duration > 0 ? Math.min(100, Math.ceil(METER_SECONDS / duration) - 1) : 0;
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostats",
        "-nostdin",
        ...(repeats > 0 ? ["-stream_loop", String(repeats)] : []),
        "-i",
        file,
        "-map",
        "0:a:0",
        "-af",
        "ebur128",
        "-f",
        "null",
        "-",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.once("error", reject);
    child.once("close", () => {
      // The summary after "Integrated loudness:" holds the final value.
      const value = /Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/.exec(stderr)?.[1];
      const lufs = value === undefined ? Number.NaN : Number(value);
      // The meter reports its floor, -70 LUFS, when nothing passed its gate.
      resolve(Number.isFinite(lufs) && lufs > -70 ? lufs : undefined);
    });
  });
}

function round(value: number, scale: number): number {
  return Math.round(value * scale) / scale;
}
