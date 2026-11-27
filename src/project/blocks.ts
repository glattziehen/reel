/**
 * The marked block reel keeps in a shared file (plan: Files have one of three
 * owners). reel owns the marker lines and everything between them; every
 * other byte of the file is the user's.
 */
export type BlockSyntax = {
  begin(version: string): string;
  /** Matches a begin marker line of any version. */
  isBegin: RegExp;
  end: string;
};

export const markdownBlock: BlockSyntax = {
  begin: (version) => `<!-- reel:begin v${version} -->`,
  isBegin: /^<!-- reel:begin(?: v\S+)? -->$/,
  end: "<!-- reel:end -->",
};

export const gitignoreBlock: BlockSyntax = {
  begin: (version) => `# reel:begin v${version}`,
  isBegin: /^# reel:begin(?: v\S+)?$/,
  end: "# reel:end",
};

/** Markers that do not enclose exactly one block, so reel cannot tell where its text ends. */
export class BrokenBlockError extends Error {}

/**
 * `text` with its block replaced by `body` (lines joined by `\n`), or with a
 * new block appended when it has none. A marker is a whole line, surrounding
 * whitespace aside, so prose that mentions one does not count. The block uses
 * the file's own line ending; text outside it is kept byte for byte.
 */
export function upsertBlock(
  text: string,
  body: string,
  syntax: BlockSyntax,
  version: string,
): string {
  const eol = /\r\n|\n/.exec(text)?.[0] ?? "\n";
  const block = [syntax.begin(version), ...body.split("\n"), syntax.end].join(eol);
  const begins: Line[] = [];
  const ends: Line[] = [];
  for (const line of lines(text)) {
    const content = text.slice(line.start, line.end).trim();
    if (syntax.isBegin.test(content)) begins.push(line);
    if (content === syntax.end) ends.push(line);
  }
  const [begin] = begins;
  const [end] = ends;
  if (begin === undefined && end === undefined) {
    if (text === "") return `${block}${eol}`;
    const separator = text.endsWith("\n") ? eol : `${eol}${eol}`;
    return `${text}${separator}${block}${eol}`;
  }
  if (begins.length === 1 && ends.length === 1 && begin!.number < end!.number) {
    return `${text.slice(0, begin!.start)}${block}${text.slice(end!.end)}`;
  }
  const where = (kind: string, found: Line[]) =>
    `${found.length} ${kind} marker${found.length === 1 ? "" : "s"}${found.length === 0 ? "" : ` (line ${found.map((line) => line.number).join(", ")})`}`;
  throw new BrokenBlockError(
    `${where("reel:begin", begins)} and ${where("reel:end", ends)}; reel rewrites only the lines from one begin marker to the end marker after it`,
  );
}

type Line = { number: number; start: number; end: number };

/** Each line's span without its terminator; `number` counts from 1. */
function lines(text: string): Line[] {
  const found: Line[] = [];
  let start = 0;
  for (const match of text.matchAll(/\r?\n/g)) {
    found.push({ number: found.length + 1, start, end: match.index });
    start = match.index + match[0].length;
  }
  if (start < text.length) found.push({ number: found.length + 1, start, end: text.length });
  return found;
}
