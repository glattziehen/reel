import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { firstLine } from "../tools.ts";
import { ffmpegAudio } from "./decode.ts";

export type Word = { text: string; t0: number; t1: number };

/** Names the whisper.cpp model when `--model` is absent. */
export const MODEL_ENV = "REEL_WHISPER_MODEL";

/**
 * Where reel finds `whisper-cli` and `model.bin` when `PATH` and the model
 * settings name none: the skill's install script puts them here, so they work
 * in every later shell without changing its `PATH` or environment. From the
 * environment only, so a run given its own environment looks nowhere else.
 */
export function whisperHome(): string | undefined {
  const cache =
    process.env["XDG_CACHE_HOME"] || (process.env["HOME"] && join(process.env["HOME"], ".cache"));
  return cache ? join(cache, "whisper.cpp") : undefined;
}

/** `whisper-cli` from `PATH`, else from `whisperHome()`, with the first line of its `--version`. */
export async function findWhisper(): Promise<{ command: string; version: string } | undefined> {
  const home = whisperHome();
  for (const command of ["whisper-cli", ...(home ? [join(home, "whisper-cli")] : [])]) {
    const version = await firstLine(command, ["--version"]);
    if (version !== undefined) return { command, version };
  }
  return undefined;
}

/** The model `--model` or `REEL_WHISPER_MODEL` names, else `whisperHome()`'s `model.bin` when it exists. */
export async function findModel(flag: string | undefined): Promise<string | undefined> {
  const named = flag || process.env[MODEL_ENV];
  if (named) return named;
  const home = whisperHome();
  if (home === undefined) return undefined;
  const path = join(home, "model.bin");
  return (await stat(path).catch(() => undefined))?.isFile() ? path : undefined;
}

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
export async function transcribeWords(
  file: string,
  whisper: string,
  model: string,
): Promise<Word[]> {
  const info = await stat(model).catch(() => undefined);
  if (info === undefined || !info.isFile()) throw new Error(`no whisper model at ${model}`);
  const dir = await makeTempDir("reel-words-");
  try {
    const wav = join(dir, "audio.wav");
    await ffmpegAudio(file, ["-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", wav]);
    const base = join(dir, "words");
    await new Promise<void>((resolve, reject) => {
      // whisper-cli assumes English and transcribes other speech as English
      // words; `auto` detects the language, and an English-only model ignores it.
      execFile(
        whisper,
        ["-m", model, "-f", wav, "-l", "auto", "-ojf", "-ml", "1", "-sow", "-np", "-of", base],
        { maxBuffer: 64 * 1024 * 1024 },
        (error, _stdout, stderr) => {
          if (error === null) resolve();
          else reject(new Error(`whisper-cli failed: ${stderr.trim() || error.message}`));
        },
      );
    });
    return parseWhisperJson(await readFile(`${base}.json`, "utf8"));
  } finally {
    await removeTempDir(dir);
  }
}
