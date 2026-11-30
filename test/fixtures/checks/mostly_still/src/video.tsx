import { Clip, Reel, Sequence } from "reel";

// Three still slides of 3 s at 10 fps, joined by cuts: the picture changes
// on two frames of 90.
const slide = {
  background: "#000",
  color: "#fff",
  font: "32px sans-serif",
  display: "grid",
  placeContent: "center",
};
const titles = ["First idea", "Second idea", "Third idea"];

export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Sequence>
        {titles.map((title) => (
          <Clip key={title} frames={30} style={slide}>
            <p style={{ margin: 0 }}>{title}</p>
          </Clip>
        ))}
      </Sequence>
    </Reel>
  );
}
