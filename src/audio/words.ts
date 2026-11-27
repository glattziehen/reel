import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAudio } from "./decode.ts";

export type Word = { text: string; t0: number; t1: number };

/** Where `reel audio` looks for a whisper.cpp model when `--model` is absent. */
export const MODEL_ENV = "REEL_WHISPER_MODEL";

type WhisperJson = {
  transcription: { text: string; offsets: { from: number; to: number } }[];
};

/**
 * Words from whisper.cpp's `-ojf` JSON, run with `-ml 1 -sow` so that each
 * segment holds one word. Drops empty segments and the model's non-speech
 * annotations, such as `[BLANK_AUDIO]` or `(upbeat music)`, which span
 * several segments.
 */
export function parseWhisperJson(source: string): Word[] {
  const { transcription } = JSON.parse(source) as WhisperJson;
  const words: Word[] = [];
  let closing: string | undefined;
  for (const segment of transcription) {
    const text = segment.text.trim();
    if (text === "") continue;
    if (closing === undefined && (text.startsWith("[") || text.startsWith("("))) {
      closing = text.startsWith("[") ? "]" : ")";
    }
    if (closing !== undefined) {
      if (text.endsWith(closing)) closing = undefined;
      continue;
    }
    words.push({ text, t0: segment.offsets.from / 1000, t1: segment.offsets.to / 1000 });
  }
  return words;
}

/**
 * Transcribes `file` with whisper.cpp's `whisper-cli`. FFmpeg first converts
 * it to the 16 kHz mono WAV whisper.cpp reads, so any format FFmpeg decodes
 * works.
 */
export async function transcribeWords(file: string, model: string): Promise<Word[]> {
  const info = await stat(model).catch(() => undefined);
  if (info === undefined || !info.isFile()) throw new Error(`no whisper model at ${model}`);
  const dir = await mkdtemp(join(tmpdir(), "reel-words-"));
  try {
    const wav = join(dir, "audio.wav");
    await ffmpegAudio(file, ["-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", wav]);
    const base = join(dir, "words");
    await new Promise<void>((resolve, reject) => {
      execFile(
        "whisper-cli",
        ["-m", model, "-f", wav, "-ojf", "-ml", "1", "-sow", "-np", "-of", base],
        { maxBuffer: 64 * 1024 * 1024 },
        (error, _stdout, stderr) => {
          if (error === null) resolve();
          else reject(new Error(`whisper-cli failed: ${stderr.trim() || error.message}`));
        },
      );
    });
    return parseWhisperJson(await readFile(`${base}.json`, "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
