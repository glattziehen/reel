import { countWords, readSeconds } from "./read.ts";

/** A spoken word, timed in frames of the audio it was heard in. */
type Word = { readonly text: string; readonly f0: number; readonly f1: number };

/** A transcribed line: the output of `reel audio --json` in the project, imported as it is. */
type Line = { readonly fps: number; readonly words: readonly Word[] };

/** The caption on screen at a frame. */
export type Caption = {
  /** The caption's words, in order. */
  words: string[];
  /** Index in `words` of the word being spoken, or the last one spoken while the voice pauses. */
  active: number;
  /** The first frame the caption shows. */
  start: number;
  /** The frame after its last. */
  end: number;
};

/** How long a caption stays after its last word when silence follows. */
const LINGER_SECONDS = 0.5;
/** A silence this long between two words is a place to start a new caption. */
const PAUSE_SECONDS = 0.3;
/** A word ending a sentence or clause, closing quotes and brackets allowed. */
const CLAUSE_END = /[.,!?;:…][”’"')\]]*$/;

type Group = { first: number; last: number; start: number; end: number };

// Grouping is a function of the words, the fps and `chars`; it is kept per
// words array, an imported JSON module's array being the same on every frame.
// The words must not be changed after the first call.
const groupsOf = new WeakMap<readonly Word[], Map<string, Group[]>>();

/**
 * Groups a line's words into captions of at most `chars` characters and
 * returns the one showing at `frame` (a frame of the audio the words were
 * timed in, at the line's fps), or `null` between captions. Each caption
 * starts on its first word and ends on the next caption's first word, or half
 * a second after its last word when a silence follows, but not before the
 * full read time `line_too_brief` allows 0.75 of. Once a caption is long
 * enough to read, it ends at a clause's end or a pause; before that, only
 * `chars` ends it, so a small `chars` can make it brief, as can a clip that
 * ends before it does. A word longer than `chars`, or words starting on the
 * same frame, stay in one caption past `chars`.
 */
export function caption(line: Line, frame: number, chars = 32): Caption | null {
  const { fps, words } = line;
  let byOptions = groupsOf.get(words);
  if (byOptions === undefined) groupsOf.set(words, (byOptions = new Map()));
  const key = `${fps}:${chars}`;
  let groups = byOptions.get(key);
  if (groups === undefined) byOptions.set(key, (groups = group(words, fps, chars)));

  const shown = groups.find((one) => one.start <= frame && frame < one.end);
  if (shown === undefined) return null;
  const own = words.slice(shown.first, shown.last + 1);
  return {
    words: own.map((word) => word.text),
    // The caption starts on its first word's f0, so one word has always started.
    active: own.findLastIndex((word) => word.f0 <= frame),
    start: shown.start,
    end: shown.end,
  };
}

function group(words: readonly Word[], fps: number, chars: number): Group[] {
  const groups: Group[] = [];
  let first = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const next = words[i + 1];
    // Words starting on one frame stay together: a cut between them would show
    // the second before it starts, or end a caption on the frame it starts.
    if (next?.f0 === word.f0) continue;
    const start = words[first]!.f0;
    const text = words
      .slice(first, i + 1)
      .map((one) => one.text)
      .join(" ");
    const needed = readSeconds(countWords(text)) * fps;
    const end = Math.min(
      next?.f0 ?? Infinity,
      Math.ceil(Math.max(word.f1 + LINGER_SECONDS * fps, start + needed)),
    );
    if (next !== undefined) {
      const fits = text.length + 1 + next.text.length <= chars;
      const breaks = CLAUSE_END.test(word.text) || next.f0 - word.f1 >= PAUSE_SECONDS * fps;
      if (fits && !(end - start >= needed && breaks)) continue;
    }
    groups.push({ first, last: i, start, end });
    first = i + 1;
  }
  return groups;
}
