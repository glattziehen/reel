// One track's sound as the mix hears it: decoded through `trackChain`,
// levelled to its `data-loudness`, scaled by its `data-volume`. The render
// gives FFmpeg the gains measured here; the analysis applies them itself.
import { availableParallelism } from "node:os";
import { gainAt, type AudioTrack } from "../media/clips.ts";
import { limiter } from "../media/video.ts";
import { MIX_RATE, trackChain, trackInput, type Levels, type ReadyTrack } from "../render/audio.ts";
import { run } from "../tools.ts";
import { integrated, powerSums } from "./loudness.ts";

/**
 * The track's sound from its first sample, before its gain: interleaved
 * stereo at MIX_RATE.
 */
export async function decodeTrack(ready: ReadyTrack): Promise<Float32Array> {
  const { stdout } = await run("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    ...trackInput(ready),
    "-filter_complex",
    `${trackChain(ready.track, 0)}[out]`,
    "-map",
    "[out]",
    "-f",
    "f32le",
    "-",
  ]);
  const samples = new Float32Array(stdout.length >> 2);
  new Uint8Array(samples.buffer).set(stdout.subarray(0, samples.length * 4));
  return samples;
}

/**
 * The linear gain that brings `stereo`, a track's whole sound before its
 * gain, to `target` LUFS of integrated loudness; `undefined` for silence,
 * which no gain levels.
 */
export function levelGain(target: number, stereo: Float32Array): number | undefined {
  const loudness = integrated(powerSums(stereo), 0, stereo.length >> 1);
  return loudness === undefined ? undefined : 10 ** ((target - loudness) / 20);
}

/**
 * The levelling gain of every track of `ready` with `data-loudness`, each
 * measured as placed in `authored`, the tracks over the whole video, so a
 * range or scene is levelled as the full render is. Each is decoded once,
 * in parallel.
 */
export async function trackLevels(ready: ReadyTrack[], authored: AudioTrack[]): Promise<Levels> {
  const byMedia = new Map(authored.map((track) => [track.media, track]));
  const levelled = ready.flatMap(({ track, file }): ReadyTrack[] => {
    const whole = byMedia.get(track.media);
    return track.loudness === undefined || whole === undefined ? [] : [{ track: whole, file }];
  });
  const limit = limiter(availableParallelism());
  const gains = await Promise.all(
    levelled.map((one) =>
      limit(async () => levelGain(one.track.loudness!, await decodeTrack(one))),
    ),
  );
  return new Map(
    levelled.flatMap(({ track }, i) => (gains[i] === undefined ? [] : [[track.media, gains[i]]])),
  );
}

/**
 * Scales `stereo`, a track's sound from its first sample, by its gain
 * times `level`, per sample as the mix's `aeval` does.
 */
export function applyGain(stereo: Float32Array, track: AudioTrack, level: number): void {
  const points = track.volume;
  if (points.length === 1) {
    const gain = points[0]!.gain * level;
    if (gain !== 1) for (let i = 0; i < stereo.length; i++) stereo[i]! *= gain;
    return;
  }
  for (let i = 0; i < stereo.length; i += 2) {
    const gain = gainAt(track, (i >> 1) / MIX_RATE) * level;
    stereo[i]! *= gain;
    stereo[i + 1]! *= gain;
  }
}
