import { Clip, Reel } from "reel";

const quarter = { position: "absolute", width: 160, height: 90 } as const;
const third = { position: "absolute", top: 90, width: 53, height: 90 } as const;

// The test writes public/spin.gif: red 0.1 s, lime 0.2 s, blue 0.3 s,
// yellow 0.4 s; and public/blink.gif: red for 0.01 s, which browsers show
// for 0.1 s, then lime 0.2 s; and public/spin.apng, .webp and .avif. All loop.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={30} style={{ background: "#000" }}>
        {/* Loops from frame 0. */}
        <img src="/spin.gif" alt="" style={{ ...quarter, left: 0, top: 0 }} />
        {/* Starts with its clip on frame 5 and keeps its last frame. */}
        <Clip start={5} frames={25}>
          <img src="/spin.gif" alt="" data-hold style={{ ...quarter, left: 160, top: 0 }} />
        </Clip>
        <img src="/blink.gif" alt="" style={{ ...quarter, left: 0, top: 90 }} />
        {/* Red, lime, blue, yellow, 0.1 s each, looping. */}
        <img src="/spin.apng" alt="" style={{ ...third, left: 160 }} />
        <img src="/spin.webp" alt="" style={{ ...third, left: 213 }} />
        <img src="/spin.avif" alt="" style={{ ...third, left: 266 }} />
      </Clip>
    </Reel>
  );
}
