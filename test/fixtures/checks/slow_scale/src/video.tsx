import { Clip, Reel, lerp, progress, useFrame } from "reel";

// A chart under the slow scale that dead_stretch's fix suggests, from an
// eval run: a pure function of the frame. Chromium once drew the right ends
// of its grid lines from an earlier frame when the frame before the capture
// was seeked but never drawn, so the determinism check reported it.
const line = { position: "absolute", left: 0, right: 0, borderTop: "2px solid #d6cfc2" } as const;
const label = { position: "absolute", right: "calc(100% + 24px)", top: -22, fontSize: 32 } as const;

function Chart() {
  const scale = lerp(1, 1.025, progress(useFrame(), 0, 240));
  return (
    <div style={{ height: "100%", display: "grid", placeItems: "center", background: "#f4efe6" }}>
      <div style={{ display: "grid", justifyItems: "center", gap: 90, scale }}>
        <h1 style={{ margin: 0, fontSize: 96 }}>Revenue 2025</h1>
        <div style={{ position: "relative", marginLeft: 120, width: 1400, height: 600 }}>
          {[0, 1, 2, 3].map((m) => (
            <div key={m} style={{ ...line, bottom: m * 200 }}>
              <span style={label}>${m}M</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip name="chart" frames={240}>
        <Chart />
      </Clip>
    </Reel>
  );
}
