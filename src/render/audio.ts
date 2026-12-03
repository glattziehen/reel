// The render's soundtrack: every placed <audio>, and every <video> without
// `muted`, mixed by FFmpeg into the MP4. Audio never comes from the browser.
import type { Finding } from "../checks/findings.ts";
import type { AudioTrack } from "../media/clips.ts";
import { locateMedia, missingMedia } from "../media/files.ts";
import { run } from "../tools.ts";

/** Mix sample rate: AAC's usual rate, and the one video players expect. */
const MIX_RATE = 48_000;

/** Seconds a track's input seeks before the point it plays from. */
const PREROLL = 1;

/**
 * Seconds of silence after a sped-up track's source: `atempo` works on
 * windows of tens of milliseconds and emits nothing for a shorter input.
 */
const TEMPO_TAIL = 0.5;

/** Samples `aloop` may hold: its maximum; it keeps only what its input gives. */
const LOOP_SIZE = 2 ** 31 - 1;

/** FFmpeg inputs and a filter graph whose `[mix]` output is the soundtrack. */
export type MixPlan = { inputs: string[]; filter: string };

/**
 * Checks every track's file and builds the mix for an output of `seconds`.
 * Tracks are summed at their own volume, not scaled down by their number,
 * so a voice keeps its level when music joins it; a limiter catches only the
 * peaks where the sum would clip. A missing file, an undecodable one, or a
 * `<video>` without `muted` that has no sound is a finding, and its track
 * is left out.
 */
export async function planMix(
  root: string,
  tracks: AudioTrack[],
  seconds: number,
  firstInput: number,
): Promise<{ plan: MixPlan | undefined; findings: Finding[] }> {
  const checked = new Map<string, Promise<string | Finding>>();
  const check = (track: AudioTrack) => {
    const key = `${track.kind}:${track.src}`;
    let result = checked.get(key);
    if (result === undefined) {
      result = checkFile(root, track);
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
      const key = JSON.stringify(result);
      if (!seen.has(key)) findings.push(result);
      seen.add(key);
      return;
    }
    const label = `a${chains.length}`;
    // A decoder is not exact right after a seek (MP3 lost a click 27 ms past
    // one), so the input seeks up to PREROLL early and the decoded samples
    // are trimmed at `from` exactly. A sped-up track is cut at both ends of
    // its source first, so nothing past a cut reaches `atempo`, then padded
    // with silence, since `atempo` emits nothing for a stretch shorter than
    // its window (one frame of a range at 0.5×); the output is cut after it.
    // A loop reads its stretch from its start instead, repeats it in memory
    // and is cut from `from` on, so the mix and the viewer wrap alike.
    const { loop } = track;
    const begin = loop?.start ?? track.from;
    const seek = Math.max(0, begin - PREROLL);
    const skip = Math.round((begin - seek) * MIX_RATE);
    const source = Math.round(track.duration * track.speed * MIX_RATE);
    // Seconds of input to read: to the loop's end, else all of a loop, else what plays.
    const read =
      loop === undefined ? track.from + track.duration * track.speed : (loop.end ?? Infinity);
    inputs.push(
      ...(seek > 0 ? ["-ss", seek.toFixed(6)] : []),
      ...(read === Infinity ? [] : ["-t", (read - seek).toFixed(6)]),
      "-i",
      result,
    );
    let cut: string;
    if (loop === undefined) {
      cut = `atrim=start_sample=${skip}:end_sample=${skip + source}`;
    } else {
      const phase = Math.round((track.from - loop.start) * MIX_RATE);
      const body =
        loop.end === undefined
          ? ""
          : `:end_sample=${skip + Math.round((loop.end - loop.start) * MIX_RATE)}`;
      // aloop keeps what it read when its input ends before `size`, so the
      // whole stretch repeats without reel knowing the file's length.
      cut = `atrim=start_sample=${skip}${body},aloop=loop=-1:size=${LOOP_SIZE},atrim=start_sample=${phase}:end_sample=${phase + source}`;
    }
    chains.push(
      // aresample turns the input's timestamps into samples: a stream that starts
      // after the container's start, or has gaps, gets silence there, counted
      // from the same origin as the video's frames. Its default fills only gaps
      // over 100 ms; 1 ms keeps a shorter one from pulling the rest early.
      `[${firstInput + chains.length}:a:0]aresample=async=1:min_hard_comp=0.001:first_pts=0,aformat=sample_rates=${MIX_RATE}:channel_layouts=stereo,${cut},asetpts=N/SR/TB,${tempo(track.speed)}${gain(track.volume)},atrim=end_sample=${Math.round(track.duration * MIX_RATE)},adelay=delays=${Math.round(track.start * MIX_RATE)}S:all=1[${label}]`,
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

/**
 * Filters that play a track `speed` times faster with its pitch kept, each
 * followed by a comma; none at 1. `atempo` takes 0.5 to 100, so another
 * rate is a chain of factors in that range.
 */
export function tempo(speed: number): string {
  if (speed === 1) return "";
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error(`cannot play a sound at speed ${speed}`);
  const factors: number[] = [];
  let rest = speed;
  while (rest < 0.5) {
    factors.push(0.5);
    rest /= 0.5;
  }
  // One atempo above 2× dropped a 5 ms click entirely; stages of 2× keep it.
  while (rest > 2) {
    factors.push(2);
    rest /= 2;
  }
  factors.push(rest);
  // Sample-counted timestamps again, for the trim that follows.
  return `apad=pad_dur=${TEMPO_TAIL},${factors.map((factor) => `atempo=${factor},`).join("")}asetpts=N/SR/TB,`;
}

/**
 * The filter that applies a track's gain, `t` seconds from its start: a
 * constant `volume`, or an `aeval` of the line through its points, exact per
 * sample, where `volume` would step once per audio frame. Its stretches are
 * picked by a balanced tree of comparisons: evaluated per sample, a chain of
 * eight points cost 40% more than the tree.
 */
function gain(points: AudioTrack["volume"]): string {
  if (points.length === 1) return `volume=${points[0]!.gain}`;
  const num = (x: number) => `(${x})`;
  // Stretch i runs from point i to point i + 1; -1 is before the first, the last after the last.
  const line = (i: number): string => {
    if (i < 0) return num(points[0]!.gain);
    if (i === points.length - 1) return num(points[i]!.gain);
    const a = points[i]!;
    const b = points[i + 1]!;
    const slope = (b.gain - a.gain) / (b.at - a.at);
    return `${num(a.gain - slope * a.at)}+${num(slope)}*t`;
  };
  const pick = (first: number, last: number): string => {
    if (first === last) return line(first);
    const middle = Math.floor((first + last) / 2);
    return `if(lt(t,${num(points[middle + 1]!.at)}),${pick(first, middle)},${pick(middle + 1, last)})`;
  };
  return `aeval='val(ch)*${pick(-1, points.length - 1)}':c=same`;
}

/** The file's real path, or the finding that says why it cannot be mixed. */
async function checkFile(root: string, track: AudioTrack): Promise<string | Finding> {
  const what = track.kind === "video" ? "video" : "audio";
  const located = await locateMedia(root, track.src);
  if ("problem" in located) return missingMedia(what, located, track.at);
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
      : (JSON.parse(probe.stdout.toString()) as {
          streams?: unknown[];
          packets?: { size?: string }[];
        });
  let problem =
    parsed === undefined
      ? "cannot be decoded"
      : (parsed.streams ?? []).length === 0
        ? "has no audio track"
        : !(parsed.packets ?? []).some((packet) => Number(packet.size) > 0)
          ? "has no audio samples"
          : undefined;
  // A packet is not yet sound: a stream whose codec FFmpeg cannot decode
  // has packets too, and would fail the whole mix.
  if (problem === undefined) {
    const decoded = await run("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-i",
      located.real,
      "-map",
      "0:a:0",
      "-frames:a",
      "1",
      "-f",
      "null",
      "-",
    ]).then(
      () => true,
      () => false,
    );
    if (!decoded) problem = "cannot be decoded";
  }
  if (problem !== undefined) {
    return {
      code: "media_unreadable",
      severity: "error",
      ...track.at,
      message: `${what} ${located.path} ${problem}`,
      fix:
        track.kind === "video" && problem === "has no audio track"
          ? "add muted to the <video>, which keeps it out of the mix, or use a source with sound"
          : "re-encode it to a format FFmpeg reads, e.g. `ffmpeg -i in out.wav`",
    };
  }
  return located.real;
}
