import { analyseBeats } from "../../audio/beats.ts";
import { analyseLevel } from "../../audio/level.ts";
import { MODEL_ENV, transcribeWords, type Word } from "../../audio/words.ts";
import { withPool } from "../../browser/pool.ts";
import { FindingsError, type Finding } from "../../checks/findings.ts";
import { locateVideo } from "../../project/config.ts";
import { firstLine } from "../../tools.ts";
import { defineCommand, UsageError } from "../command.ts";

export const audio = defineCommand({
  name: "audio",
  usage: "reel audio <file> [--model <path>] [--json]",
  summary: `Duration, peak, loudness, beat times, tempo and, with whisper.cpp, word timestamps of an audio file; in a project, each time also as a frame. The whisper model comes from --model or $${MODEL_ENV}.`,
  options: { model: { type: "string" } },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const file = positionals[0];
    if (file === undefined) throw new UsageError("reel audio needs an audio file");
    const model = values.model ?? process.env[MODEL_ENV];
    const [level, beats, words, project] = await Promise.all([
      analyseLevel(file),
      analyseBeats(file),
      wordsOf(file, model),
      projectFps(),
    ]);
    const findings = [...project.findings, ...(Array.isArray(words) ? [] : [words])];
    const { fps } = project;
    // The frame nearest each time, so a clip placed there starts within half a frame of it.
    const frame = (t: number) => (fps === undefined ? undefined : Math.round(t * fps));
    const json = {
      duration: level.duration,
      // Enough frames to hold the whole sound.
      ...(fps === undefined ? {} : { frames: Math.ceil(level.exact.duration * fps - 1e-9), fps }),
      ...(level.peak === undefined
        ? {}
        : {
            peak: {
              t: level.peak.t,
              // From the sample, not the time rounded to the millisecond.
              ...optional("frame", frame(level.exact.peak!)),
              db: level.peak.db,
            },
          }),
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
      `duration: ${level.duration} s${"frames" in json ? ` (${json.frames} frames at ${fps} fps)` : ""}`,
      level.peak === undefined
        ? "peak: silent"
        : `peak: ${level.peak.db} dBFS at ${fps === undefined ? `${level.peak.t} s` : `f${frame(level.exact.peak!)} · ${level.peak.t.toFixed(2)}s`}`,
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

/**
 * The project's frame rate when the command runs in one: it is a prop of the
 * video's `<Reel>`, so the video is mounted to read it, while the file is
 * analysed. A video that does not mount gives its findings instead.
 */
async function projectFps(): Promise<{ fps?: number; findings: Finding[] }> {
  const root = await locateVideo(".").catch(() => undefined);
  if (root === undefined) return { findings: [] };
  try {
    // Nothing is captured, so no footage is extracted.
    const options = { workers: 1, scale: 1, captures: () => [] };
    const fps = await withPool(root, options, async (pool) => pool.info.fps);
    return { fps, findings: [] };
  } catch (error) {
    if (error instanceof FindingsError) return { findings: error.findings };
    throw error;
  }
}

/** Word timestamps, or the finding that says why there are none. */
async function wordsOf(file: string, model: string | undefined): Promise<Word[] | Finding> {
  const unavailable = (message: string): Finding => ({
    code: "word_timestamps_unavailable",
    severity: "info",
    message,
  });
  if ((await firstLine("whisper-cli", ["--version"])) === undefined) {
    return unavailable(
      "word timestamps need whisper.cpp's whisper-cli on PATH; `reel doctor` says how to install it",
    );
  }
  if (model === undefined || model === "") {
    return unavailable(
      `word timestamps need a whisper.cpp model: pass --model <path> or set ${MODEL_ENV}`,
    );
  }
  return transcribeWords(file, model);
}
