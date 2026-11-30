import { appear, Clip, fade, Reel, Sequence, useFrame } from "reel";

// The same slides, entering in turn over a slow push-in and joined by fades.
const slide = {
  background: "#000",
  color: "#fff",
  font: "32px sans-serif",
  display: "grid",
  placeContent: "center",
};
const titles = ["First idea", "Second idea", "Third idea"];

function Slide({ title }: { title: string }) {
  const frame = useFrame();
  return (
    <div style={{ scale: 1 + frame * 0.002 }}>
      <p style={{ ...appear(frame), margin: 0 }}>{title}</p>
      <p style={{ ...appear(frame, 1), margin: 0, fontSize: 24 }}>in a few words</p>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Sequence>
        {titles.map((title, i) => (
          <Clip key={title} frames={30} style={slide} enter={i > 0 ? fade() : undefined}>
            <Slide title={title} />
          </Clip>
        ))}
      </Sequence>
    </Reel>
  );
}
