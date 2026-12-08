import { analyseBeats } from "../../audio/beats.ts";
import { analyseLevel } from "../../audio/level.ts";
import { videoMix, type MixReport } from "../../audio/mix.ts";
import {
  findModel,
  findWhisper,
  MODEL_ENV,
  transcribeWords,
  whisperHome,
  type Word,
} from "../../audio/words.ts";
import { withPool } from "../../browser/pool.ts";
import { FindingsError, type Finding } from "../../checks/findings.ts";
import { scopeOf } from "../../frames/pick.ts";
import type { VideoInfo } from "../../browser/session.ts";
import { locateMedia } from "../../media/files.ts";
import { audioTracks, jsxOrigin } from "../../media/clips.ts";
import { probeFile, SourceError } from "../../media/video.ts";
import type { Window } from "../../runtime/frames.ts";
import type { FrameSources } from "../../runtime/media.ts";
import { shift } from "../../render/encode.ts";
import {
  chooseVideos,
  listVideos,
  locateProject,
  locateVideo,
  onlyVideo,
} from "../../project/config.ts";
import { defineCommand, UsageError } from "../command.ts";

export const audio = defineCommand({
  usage:
    "reel audio <file> [--video <name>] [--model <path>] [--json] | reel audio [--video <name>] [--scene <name>] [--json]",
  summary: `Duration, peak, loudness, beat times, tempo and, with whisper.cpp, word timestamps of an audio file; in a project, each time also as a frame of the video (--video names one of several). The whisper model comes from --model, ${MODEL_ENV} or model.bin in ~/.cache/whisper.cpp, beside a whisper-cli that is not on PATH. Without a file, in a project: how the video's mix sounds, by track and scene, where the limiter works and where it is silent.`,
  options: { model: { type: "string" }, scene: { type: "string" }, video: { type: "string" } },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const file = positionals[0];
    if (file === undefined) {
      if (values.model !== undefined) throw new UsageError("--model needs an audio file");
      return mixCommand(values.video, values.scene);
    }
    if (values.scene !== undefined)
      throw new UsageError("--scene works on the video's mix, without a file");
    // Settled before any analysis starts, so a wrong --video fails at once.
    const video = await videoOf(values.video);
    const [level, beats, words, project] = await Promise.all([
      analyseLevel(file),
      analyseBeats(file),
      wordsOf(file, values.model),
      video === undefined ? NO_PROJECT : projectFps(video.root, video.name),
    ]);
    const findings = [...project.findings, ...(Array.isArray(words) ? [] : [words])];
    const { fps } = project;
    // The frame nearest each time, so a clip placed there starts within half a frame of it.
    const frame = (t: number) => (fps === undefined ? undefined : Math.round(t * fps));
    const ms = (t: number) => Math.round(t * 1000) / 1000;
    // Frames from the unrounded times; seconds shown to the millisecond.
    const peak = level.peak && {
      t: ms(level.peak.t),
      ...optional("frame", frame(level.peak.t)),
      db: level.peak.db,
    };
    const json = {
      duration: ms(level.duration),
      // Enough frames to hold the whole sound.
      ...(fps === undefined ? {} : { frames: Math.ceil(level.duration * fps - 1e-9), fps }),
      ...(peak === undefined ? {} : { peak }),
      ...(level.loudness === undefined ? {} : { loudness: level.loudness }),
      ...(beats.tempo === undefined ? {} : { tempo: beats.tempo }),
      beats: beats.beats,
      ...(fps === undefined ? {} : { beatFrames: beats.beats.map((t) => frame(t)!) }),
      ...(Array.isArray(words)
        ? {
            words: words.map((word) => ({
              ...word,
              ...optional("f0", frame(word.t0)),
              ...optional("f1", frame(word.t1)),
            })),
          }
        : {}),
      findings,
    };
    // As a person reads a time: `f45 · 1.50s` in a project, else seconds.
    const at = (t: number) => (fps === undefined ? `${t} s` : `f${frame(t)} · ${t.toFixed(2)}s`);
    const text = [
      `duration: ${json.duration} s${"frames" in json ? ` (${json.frames} frames at ${fps} fps)` : ""}`,
      peak === undefined
        ? "peak: silent"
        : `peak: ${peak.db} dBFS at ${fps === undefined ? `${peak.t} s` : `f${peak.frame} · ${peak.t.toFixed(2)}s`}`,
      ...(level.loudness === undefined ? [] : [`loudness: ${level.loudness} LUFS`]),
      beats.tempo === undefined ? "tempo: no steady beat" : `tempo: ${beats.tempo} bpm`,
      beats.beats.length === 0
        ? "beats: none"
        : `beats (${beats.beats.length}): ${beats.beats.map(at).join(fps === undefined ? " " : ", ")}`,
      ...(Array.isArray(words)
        ? [
            `words (${words.length}):`,
            ...words.map((word) => `  ${at(word.t0)} – ${at(word.t1)} ${word.text}`),
          ]
        : []),
    ].join("\n");
    return { json, text, findings };
  },
});

function optional<K extends string>(key: K, value: number | undefined): Partial<Record<K, number>> {
  return (value === undefined ? {} : { [key]: value }) as Partial<Record<K, number>>;
}

const NO_PROJECT: { fps?: number; findings: Finding[] } = { findings: [] };

/**
 * The video whose frames the times are also given in. None outside a
 * project, or in one with no video yet: the file's times are all there is;
 * `--video` there is a usage error.
 */
async function videoOf(name?: string): Promise<{ root: string; name: string } | undefined> {
  const root = await locateProject(".").catch(() => undefined);
  const videos = root === undefined ? [] : await listVideos(root);
  if (root === undefined || (name === undefined && videos.length === 0)) {
    if (name !== undefined)
      throw new UsageError("--video names a video of a project; this is none");
    return undefined;
  }
  return { root, name: onlyVideo(chooseVideos(root, videos, name)).name };
}

/**
 * The video's frame rate: it is a prop of its `<Reel>`, so the video is
 * mounted to read it, while the file is analysed. A video that does not
 * mount gives its findings instead.
 */
async function projectFps(
  root: string,
  name: string,
): Promise<{ fps?: number; findings: Finding[] }> {
  try {
    // Nothing is captured, so no footage is extracted.
    const options = { workers: 1, scale: 1, video: name, captures: () => [] };
    const fps = await withPool(root, options, async (pool) => pool.info.fps);
    return { fps, findings: [] };
  } catch (error) {
    if (error instanceof FindingsError) return { findings: error.findings };
    throw error;
  }
}

/** Word timestamps, or the finding that says why there are none. */
async function wordsOf(file: string, flag: string | undefined): Promise<Word[] | Finding> {
  const unavailable = (message: string): Finding => ({
    code: "word_timestamps_unavailable",
    severity: "note",
    message,
    fix: 'install both as "Word timings" in .agents/skills/reel/voiceover.md shows, in about a minute',
  });
  const [whisper, model] = await Promise.all([findWhisper(), findModel(flag)]);
  const home = whisperHome() ?? "~/.cache/whisper.cpp";
  if (whisper === undefined) {
    return unavailable(`word timestamps need whisper.cpp's whisper-cli, on PATH or in ${home}`);
  }
  if (model === undefined) {
    return unavailable(
      `word timestamps need a whisper.cpp model: ${home}/model.bin, --model <path> or ${MODEL_ENV}`,
    );
  }
  return transcribeWords(file, whisper.command, model);
}

/** `reel audio` without a file: the video's mix, measured without encoding it. */
async function mixCommand(name: string | undefined, scene: string | undefined) {
  const project = await locateProject(".").catch(() => undefined);
  if (project === undefined) {
    throw new UsageError("reel audio needs an audio file, or a project to report its mix");
  }
  const { root, video } = await locateVideo(project, name);
  // Mounted once for the clips and media; nothing is captured, so no footage is extracted.
  const options = { workers: 1, scale: 1, video: video.name, captures: () => [] };
  const { info, scope, pageFindings } = await withPool(root, options, async (pool) => {
    const scope = scopeOf(pool.info, scene);
    return { info: pool.info, scope, pageFindings: shift(pool.findings(), scope.first) };
  });
  const held = await heldPictures(root, info, scope);
  const mix = await videoMix(root, info, scope, held.pictures);
  const report = mix.report;
  const frames = scope.end - scope.first;
  const findings = [...pageFindings, ...held.findings, ...mix.findings, ...report.findings];
  const json = { fps: info.fps, frames, ...report, findings };
  return { json, text: mixText(json), findings };
}

/**
 * The picture end of each held `<video>` heard in `scope`: its sound stops
 * there. Probed, not extracted. A picture that cannot be read is
 * `media_unreadable`, as capture reports it, and `null`, which leaves its
 * sound out as capture leaves its picture out; a missing file is left to
 * the mix's own file check.
 */
async function heldPictures(
  root: string,
  info: VideoInfo,
  scope: Window,
): Promise<{ pictures: FrameSources; findings: Finding[] }> {
  const held = audioTracks(info, scope)
    .map((track) => info.media[track.media]!)
    .filter((one) => one.kind === "video" && one.hold);
  const pictures: FrameSources = {};
  const findings: Finding[] = [];
  await Promise.all(
    [...new Map(held.map((one) => [one.src, one])).values()].map(async (media) => {
      const located = await locateMedia(root, media.src);
      if ("problem" in located) return;
      try {
        pictures[media.src] = { dir: "", ...(await probeFile(located.real)) };
      } catch (error) {
        if (!(error instanceof SourceError)) throw error;
        pictures[media.src] = null;
        findings.push({
          code: "media_unreadable",
          severity: "error",
          ...jsxOrigin(media),
          message: `video ${located.path} cannot be decoded: ${error.message}`,
          fix: "re-encode it to a format FFmpeg reads, e.g. `ffmpeg -i in -c:v libx264 out.mp4`",
        });
      }
    }),
  );
  return { pictures, findings };
}

/** One line per track, scene, limiter cut and silence; levels in LUFS and dB. */
function mixText(mix: MixReport & { fps: number; frames: number }): string {
  const span = ([first, last]: [number, number]) => `f${first}–f${last}`;
  const signed = (db: number) => `${db >= 0 ? "+" : ""}${db}`;
  const level = (lufs: number | undefined) => (lufs === undefined ? "silent" : `${lufs} LUFS`);
  const lines = [
    `mix: ${mix.frames} frames at ${mix.fps} fps, ${level(mix.loudness)}${mix.peak === undefined ? "" : `, peak ${signed(mix.peak.db)} dBFS before the limiter at f${mix.peak.frame}`}`,
  ];
  if (mix.tracks.length === 0) return [...lines, "no sound"].join("\n");
  lines.push("tracks:");
  for (const track of mix.tracks) {
    const where = track.file === undefined ? "" : ` · ${track.file}:${track.line}`;
    lines.push(
      `  ${track.frames === undefined ? "never heard" : span(track.frames)} ${track.src}${track.voice ? " (voice)" : ""}: ${level(track.loudness)}${track.peak === undefined ? "" : `, peak ${signed(track.peak)} dBFS`}${track.gain === undefined ? "" : `, levelled ${signed(track.gain)} dB`}${track.ranOut ? ", ends before its clip" : ""}${where}`,
    );
  }
  lines.push("segments:");
  for (const segment of mix.segments) {
    lines.push(
      `  ${span(segment.frames)}${segment.clip === undefined ? "" : ` ${segment.clip}`}: ${level(segment.loudness)}${segment.voice === undefined ? "" : `, voice ${signed(segment.voice)} dB over the rest`}`,
    );
  }
  for (const cut of mix.limiter) lines.push(`limiter: ${span(cut.frames)} must cut ${cut.db} dB`);
  for (const silence of mix.silences) {
    lines.push(
      `silence: ${span(silence.frames)}${silence.after === undefined ? "" : `, after ${silence.after} ran out`}`,
    );
  }
  return lines.join("\n");
}
