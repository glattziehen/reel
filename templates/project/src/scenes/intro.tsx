import { ease, lerp, progress, useFrame } from "reel";

export function Intro() {
  const frame = useFrame();
  const title = progress(frame, 0, 20, ease.out);
  const line = progress(frame, 15, 45, ease.inOut);
  // The title shows from frame 0: the first frame is the video's thumbnail.
  return (
    <div className="intro">
      <h1 style={{ scale: lerp(0.9, 1, title), translate: `0 ${lerp(40, 0, title)}px` }}>
        Hello, reel
      </h1>
      <div className="line" style={{ scale: `${line} 1` }} />
    </div>
  );
}
