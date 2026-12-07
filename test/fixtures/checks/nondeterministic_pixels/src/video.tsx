import { Clip, Reel, Sequence, useFrame } from "reel";

// Clips of 10 frames at 10 fps: image 0–9, edge 10–19, clean 20–29. In the
// first two, what is drawn depends on the frame the component rendered
// before, but no element's box, opacity or text does. So the two seek paths
// give pixels that differ only inside a picture, or only along the
// anti-aliased edges of a box under a fractional scale, as a decode or a
// fractional scale can make them differ.
const page = { background: "#000" };
const box = { position: "absolute", top: 60, width: 40, height: 40 } as const;

/**
 * Whether the component last rendered this frame or a later one: never on a
 * page that seeks forward, as the check's first view does.
 */
function useRevisited(seen: { frame: number }): boolean {
  const frame = useFrame();
  const revisited = seen.frame >= frame;
  seen.frame = frame;
  return revisited;
}

const picture = { frame: -1 };
const edge = { frame: -1 };

function Picture() {
  const fill = useRevisited(picture) ? "red" : "blue";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="${fill}"/></svg>`;
  return (
    <img // expect
      src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
      style={{ ...box, left: 40 }}
    />
  );
}

/**
 * The box scaled by 1.005 or 1.02: its edges at 39.9 and 80.1 px or at 39.6
 * and 80.4 px, the same whole pixels with other coverage of the edge pixels.
 */
function Edge() {
  const scale = useRevisited(edge) ? 1.02 : 1.005;
  return <div /* expect */ style={{ ...box, left: 40, scale, background: "#fff" }} />;
}

/** The same box under a fractional scale computed from the frame. */
function Clean() {
  return <div style={{ ...box, left: 40, scale: 1 + useFrame() * 0.003, background: "#fff" }} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="image" frames={10} style={page}>
          <Picture />
        </Clip>
        <Clip name="edge" frames={10} style={page}>
          <Edge />
        </Clip>
        <Clip name="clean" frames={10} style={page}>
          <Clean />
        </Clip>
      </Sequence>
    </Reel>
  );
}
