import { appear, progress, useFrame } from "reel";

type Props = {
  numeral: string;
  headline: string;
  line: string;
  // The clip frame by which the caption has faded out, so the next one
  // enters on an empty column instead of crossing it.
  until: number;
};

// The left column of each step: a numeral, a headline and one line under it.
export function Caption({ numeral, headline, line, until }: Props) {
  const frame = useFrame();
  // A few empty frames before the entrance keep consecutive captions apart.
  const enter = frame - 6;
  return (
    <div className="caption" style={{ opacity: 1 - progress(frame, until - 16, until - 4) }}>
      <p className="numeral" style={appear(enter)}>
        {numeral}
      </p>
      <h2 className="headline" style={appear(enter, 1)}>
        {headline}
      </h2>
      <p className="subline" style={appear(enter, 2)}>
        {line}
      </p>
    </div>
  );
}
