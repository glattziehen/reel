// The render's soundtrack: every placed <audio> and <video data-audio>,
// mixed by FFmpeg into the MP4. Audio never comes from the browser.
import type { Finding } from "../checks/findings.ts";
import type { AudioTrack } from "../media/clips.ts";
import { run } from "../media/video.ts";
import { locateInside, rootAt } from "../project/paths.ts";

/** Mix sample rate: AAC's usual rate, and the one video players expect. */
export const MIX_RATE = 48_000;

/** FFmpeg inputs and a filter graph whose `[mix]` output is the soundtrack. */
export type MixPlan = { inputs: string[]; filter: string };

/**
 * Checks every track's file and builds the mix for an output of `seconds`.
 * Tracks are summed at their own volume, not scaled down by their number,
 * so a voice keeps its level when music joins it; a limiter catches only the
 * peaks where the sum would clip. A missing file, an undecodable one, or a
 * `<video data-audio>` without sound is a finding, and its track is left out.
 */
export async function planMix(
  projectRoot: string,
  tracks: AudioTrack[],
  seconds: number,
  firstInput: number,
): Promise<{ plan: MixPlan | undefined; findings: Finding[] }> {
  const project = await rootAt(projectRoot);
  const checked = new Map<string, Promise<string | Omit<Finding, "file">>>();
  const check = (track: AudioTrack) => {
    const key = `${track.kind}:${track.src}`;
    let result = checked.get(key);
    if (result === undefined) {
      result = checkFile(project, track);
      checked.set(key, result);
    }
    return result;
  };
  const results = await Promise.all(tracks.map(check));
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const inputs: string[] = [];
  const chains: string[] = [];
  results.forEach((result, i) => {
    const track = tracks[i]!;
    if (typeof result !== "string") {
      const finding = { ...result, file: track.file } as Finding;
      const key = JSON.stringify(finding);
      if (!seen.has(key)) findings.push(finding);
      seen.add(key);
      return;
    }
    const label = `a${chains.length}`;
    inputs.push(
      ...(track.from > 0 ? ["-ss", track.from.toFixed(6)] : []),
      "-t",
      track.duration.toFixed(6),
      "-i",
      result,
    );
    chains.push(
      // aresample turns the input's timestamps into samples: a stream that starts
      // after the container's start, or has gaps, gets silence there, counted
      // from the same origin as the video's frames.
      `[${firstInput + chains.length}:a:0]aresample=async=1:first_pts=0,aformat=sample_rates=${MIX_RATE}:channel_layouts=stereo,volume=${track.volume},adelay=delays=${Math.round(track.at * MIX_RATE)}S:all=1[${label}]`,
    );
  });
  if (chains.length === 0) return { plan: undefined, findings };
  const samples = Math.round(seconds * MIX_RATE);
  const labels = chains.map((_, i) => `[a${i}]`).join("");
  const filter = [
    ...chains,
    `${labels}amix=inputs=${chains.length}:normalize=0:dropout_transition=0,alimiter=limit=0.98:level=false:latency=true,apad=whole_len=${samples},atrim=end_sample=${samples}[mix]`,
  ].join(";");
  return { plan: { inputs, filter }, findings };
}

/** The file's real path, or the finding that says why it cannot be mixed. */
async function checkFile(
  project: Awaited<ReturnType<typeof rootAt>>,
  track: AudioTrack,
): Promise<string | Omit<Finding, "file">> {
  const what = track.kind === "video" ? "video" : "audio";
  const located = await locateInside(project, track.src);
  if (typeof located === "string") {
    return {
      code: "missing_file",
      severity: "error",
      message:
        located === "missing"
          ? `${what} ${track.src} does not exist in the project`
          : `${what} ${track.src} lies outside the project through a symlink`,
      fix: "add the file inside the project, or fix the path; it resolves against the module's directory",
    };
  }
  // The first packet of the first audio stream: a stream with no samples
  // (a header-only WAV) has none, and is as unusable as no stream at all.
  const probe = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "a:0",
    "-read_intervals",
    "%+#1",
    "-show_entries",
    "stream=index:packet=size",
    "-of",
    "json",
    located.real,
  ]).catch(() => undefined);
  const parsed =
    probe === undefined
      ? undefined
      : (JSON.parse(probe) as { streams?: unknown[]; packets?: { size?: string }[] });
  const problem =
    parsed === undefined
      ? "cannot be decoded"
      : (parsed.streams ?? []).length === 0
        ? "has no audio track"
        : !(parsed.packets ?? []).some((packet) => Number(packet.size) > 0)
          ? "has no audio samples"
          : undefined;
  if (problem !== undefined) {
    return {
      code: "media_unreadable",
      severity: "error",
      message: `${what} ${track.src} ${problem}`,
      fix:
        track.kind === "video" && problem === "has no audio track"
          ? "remove data-audio from the <video>, or use a source with sound"
          : "re-encode it to a format FFmpeg reads, e.g. `ffmpeg -i in out.wav`",
    };
  }
  return located.real;
}
