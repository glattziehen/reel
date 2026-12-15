import { TimelineError } from "./timeline.ts";

/**
 * A transcribed line: the output of `reel audio --json` in the project,
 * imported as it is. Its `fps` is always there and its `words` only with
 * whisper.cpp, so a line without words passes the type check and reaches
 * the error that says how to get them.
 */
type Line = {
  readonly fps: number;
  readonly words?: readonly { readonly text: string; readonly f0: number }[];
};

/** How much of the line's transcript an error quotes. */
const QUOTE_CHARS = 120;

/**
 * The frame, counted from the start of the line's audio, on which `phrase`
 * starts being spoken for the `nth` time (from 1). Case and punctuation are
 * ignored, so `"rise"` finds `Rise,`, and a phrase of several words must be
 * spoken in that order. A phrase the line does not speak `nth` times throws,
 * which fails the video's mount with `timeline_invalid`: a cue never lands
 * on a guessed frame.
 */
export function cue(line: Line, phrase: string, nth = 1): number {
  const words = line.words;
  if (words === undefined || words.length === 0) {
    throw new TimelineError(
      `cue("${phrase}"): the line has no words to cue`,
      "transcribe the line with `npm run -s reel -- audio <file> --json` once `npm run -s reel -- doctor` shows whisper-cli and whisper-model; until then start a new audio file where the cue falls and cue on its clip",
      undefined,
    );
  }
  const wanted = tokens(phrase);
  if (wanted.length === 0 || !Number.isInteger(nth) || nth < 1) {
    throw new TimelineError(
      `cue("${phrase}", ${nth}): needs a word and a whole nth of at least 1`,
      'name a spoken word or words, such as cue(line, "rise") or cue(line, "rise", 2)',
      undefined,
    );
  }
  // Each token of the transcript with the word it belongs to: "one-two" from
  // one timestamp is two tokens of one word, "costs rise" two words.
  const spoken = words.flatMap((word, i) => tokens(word.text).map((token) => ({ token, i })));
  let found = 0;
  for (let at = 0; at + wanted.length <= spoken.length; at++) {
    if (wanted.every((token, k) => spoken[at + k]!.token === token) && ++found === nth) {
      return words[spoken[at]!.i]!.f0;
    }
  }
  const said = words.map((word) => word.text).join(" ");
  const quote = said.length > QUOTE_CHARS ? `${said.slice(0, QUOTE_CHARS - 1)}…` : said;
  throw new TimelineError(
    found === 0
      ? `cue("${phrase}"): the line does not say it; it says "${quote}"`
      : `cue("${phrase}", ${nth}): the line says it ${found === 1 ? "once" : `${found} times`}`,
    "cue a word as the transcript has it, which `npm run -s reel -- audio <file>` prints; if whisper misheard it, correct its text in the JSON",
    undefined,
  );
}

/** Lower-case letters (with their combining marks) and digits, split on everything else. */
function tokens(text: string): string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((token) => token !== "");
}
