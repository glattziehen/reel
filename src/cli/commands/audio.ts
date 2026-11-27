import { analyseBeats } from "../../audio/beats.ts";
import { analyseLevel } from "../../audio/level.ts";
import { MODEL_ENV, transcribeWords, type Word } from "../../audio/words.ts";
import type { Finding } from "../../checks/findings.ts";
import { firstLine } from "../../tools.ts";
import { defineCommand, UsageError } from "../command.ts";

export const audio = defineCommand({
  name: "audio",
  usage: "reel audio <file> [--model <path>] [--json]",
  summary: `Duration, peak, loudness, beat times, tempo and, with whisper.cpp, word timestamps of an audio file. The whisper model comes from --model or $${MODEL_ENV}.`,
  options: { model: { type: "string" } },
  maxPositionals: 1,
  async run({ positionals, values }) {
    const file = positionals[0];
    if (file === undefined) throw new UsageError("reel audio needs an audio file");
    const model = values.model ?? process.env[MODEL_ENV];
    const [level, beats, words] = await Promise.all([
      analyseLevel(file),
      analyseBeats(file),
      wordsOf(file, model),
    ]);
    const findings = Array.isArray(words) ? [] : [words];
    const json = {
      ...level,
      ...(beats.tempo === undefined ? {} : { tempo: beats.tempo }),
      beats: beats.beats,
      ...(Array.isArray(words) ? { words } : {}),
      findings,
    };
    const text = [
      `duration: ${level.duration} s`,
      level.peak === undefined
        ? "peak: silent"
        : `peak: ${level.peak.db} dBFS at ${level.peak.t} s`,
      ...(level.loudness === undefined ? [] : [`loudness: ${level.loudness} LUFS`]),
      beats.tempo === undefined ? "tempo: no steady beat" : `tempo: ${beats.tempo} bpm`,
      beats.beats.length === 0
        ? "beats: none"
        : `beats (${beats.beats.length}): ${beats.beats.join(" ")}`,
      ...(Array.isArray(words)
        ? [`words (${words.length}):`, ...words.map((w) => `  ${w.t0}-${w.t1} ${w.text}`)]
        : []),
    ].join("\n");
    return { json, text, findings };
  },
});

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
