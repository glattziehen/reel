// Read time, shared by `line_too_brief` and `caption()`, so a caption grouped
// for the page is judged by the same count of words.

/** Seconds a reader needs for a line of `words` words. */
export function readSeconds(words: number): number {
  return 0.5 + 0.3 * words;
}

/**
 * Words a reader counts, for read time: word-like segments (a number with
 * its separators is one; Chinese and Japanese are split into words by the
 * ICU dictionary) plus each emoji. At least 1 for any text.
 */
export function countWords(text: string): number {
  let words = 0;
  for (const segment of wordSegmenter.segment(text)) {
    if (segment.isWordLike) words++;
    else if (/\p{Extended_Pictographic}/u.test(segment.segment)) words++;
  }
  return Math.max(1, words);
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
