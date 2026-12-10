// The component the agent writes in the video, as coloured tokens.
// k: keyword, f: function, s: string, n: number, p: plain.
export type Token = [string, "k" | "f" | "s" | "n" | "p"];

export const BEFORE: Token[][] = [
  [
    ["export function ", "k"],
    ["Sunrise", "f"],
    ["() {", "p"],
  ],
  [
    ["  const ", "k"],
    ["frame = ", "p"],
    ["useFrame", "f"],
    ["();", "p"],
  ],
  [
    ["  const ", "k"],
    ["y = frame > ", "p"],
    ["0", "n"],
    [" ? ", "p"],
    ["0", "n"],
    [" : ", "p"],
    ["400", "n"],
    [";", "p"],
  ],
  [
    ["  const ", "k"],
    ["style = {", "p"],
  ],
  [
    ["    translate: ", "p"],
    ["`0 ${y}px`", "s"],
    [",", "p"],
  ],
  [
    ["    transition: ", "p"],
    ['"translate 2s"', "s"],
    [",", "p"],
  ],
  [["  };", "p"]],
  [
    ["  return ", "k"],
    ["<", "p"],
    ["Sun", "f"],
    [" style={style} />;", "p"],
  ],
  [["}", "p"]],
];

// The fix: line 3 computes the position from the frame; line 6 goes.
export const FIXED_LINE: Token[] = [
  ["  const ", "k"],
  ["y = ", "p"],
  ["lerp", "f"],
  ["(", "p"],
  ["400", "n"],
  [", ", "p"],
  ["0", "n"],
  [", ", "p"],
  ["progress", "f"],
  ["(frame, ", "p"],
  ["0", "n"],
  [", ", "p"],
  ["60", "n"],
  ["));", "p"],
];

export const COLOURS = {
  k: "var(--teal)",
  f: "#9a6a17",
  s: "var(--terracotta)",
  n: "#7a4f8a",
  p: "var(--ink)",
};

export function length(line: Token[]): number {
  return line.reduce((sum, [text]) => sum + text.length, 0);
}

// The first `chars` characters of a line, keeping each token's colour.
export function Typed({ line, chars }: { line: Token[]; chars: number }) {
  let left = chars;
  return (
    <>
      {line.map(([text, kind], i) => {
        const shown = text.slice(0, Math.max(0, left));
        left -= text.length;
        return (
          <span key={i} style={{ color: COLOURS[kind] }}>
            {shown}
          </span>
        );
      })}
    </>
  );
}
