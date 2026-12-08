import type { ReactNode } from "react";
import { Clip, Reel, Montage, useFrame } from "reel";

// Clips of 20 frames at 10 fps: clean 0–19, bad 20–39. The bad text shows
// on frames 25–27 only, too short for three words. Then a kinetic word and a
// code block, each as brief, which are not read word by word.
const page = { background: "#000", color: "#fff", font: "16px sans-serif" };
const text = { position: "absolute", margin: 0, left: 60, top: 80 } as const;

function Flash({ children }: { children: ReactNode }) {
  const frame = useFrame();
  return <div style={{ opacity: frame >= 5 && frame < 8 ? 1 : 0 }}>{children}</div>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip name="clean" frames={20} style={page}>
          <p style={text}>Three short words</p>
        </Clip>
        <Clip name="bad" frames={20} style={page}>
          <Flash>
            <p /* expect */ style={text}>Three short words</p>
          </Flash>
        </Clip>
        <Clip name="kinetic" frames={20} style={page}>
          <Flash>
            <p style={text}>Fast.</p>
          </Flash>
        </Clip>
        <Clip name="code" frames={20} style={page}>
          <Flash>
            <pre style={{ ...text, top: 40 }}>
              {"const sum = (a, b) => a + b;\nexport default sum;"}
            </pre>
          </Flash>
        </Clip>
      </Montage>
    </Reel>
  );
}
