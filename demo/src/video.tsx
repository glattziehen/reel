import { Clip, Reel, ease, lerp, progress, useFrame } from "reel";
import { Filters } from "./paint/filters";
import { Viewer } from "./scenes/viewer";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

function Demo() {
  const f = useFrame();
  const move = (a: number, b: number) => progress(f, a, b, ease.inOut);
  const wide = move(74, 101) - move(252, 285) + move(439, 465) - move(530, 559);
  const focus = move(252, 285) - move(439, 465);
  const scale = 1.6 - 0.23 * wide + 0.74 * focus;
  const chapters = [
    {
      start: 0,
      title: (
        <>
          Your agent
          <br />
          writes <b>React.</b>
        </>
      ),
      detail: (
        <code>
          &lt;h1&gt;<b>Daybreak</b>&lt;/h1&gt;
        </code>
      ),
    },
    {
      start: 80,
      title: (
        <>
          Scrub, play and pause <b>on any frame.</b>
        </>
      ),
    },
    {
      start: 275,
      title: (
        <>
          Every frame
          <br />
          is a <b>web page.</b>
        </>
      ),
      detail: (
        <>
          Click an element to
          <br />
          comment on it.
        </>
      ),
    },
    {
      start: 443,
      title: (
        <>
          Your agent gets your note, <b>the element and the frame.</b>
        </>
      ),
    },
    {
      start: 551,
      title: (
        <>
          Your agent
          <br />
          <b>moves the title.</b>
        </>
      ),
      detail: <code>Daybreak · h1 · frame 108</code>,
    },
    {
      start: 640,
      title: (
        <>
          You review
          <br />
          the <b>result.</b>
        </>
      ),
      detail: (
        <>
          Ready to share?
          <br />
          <code>reel render</code> → MP4
        </>
      ),
    },
  ];
  const index = chapters.findLastIndex((c) => f >= c.start);
  const { start, title, detail } = chapters[index];
  const full = index === 1 || index === 3;
  const show =
    (index === 0 ? 1 : move(start, start + 13)) -
    move((chapters[index + 1]?.start ?? 800) - 10, chapters[index + 1]?.start ?? 800);
  return (
    <div className="demo">
      <Filters />
      <div className="brand">
        <svg
          width="46"
          height="46"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <rect x="2" y="2" width="20" height="20" rx="3" />
          <path d="M7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 7h5M17 17h5" />
        </svg>
        reel
      </div>
      <section
        className={full ? "banner" : "copy"}
        style={{ opacity: show, transform: `translateY(${(1 - show) * 18}px)` }}
      >
        <h2>{title}</h2>
        {detail && (
          <div className="detail" style={{ opacity: move(start + 12, start + 30) }}>
            {detail}
          </div>
        )}
      </section>
      <div
        className="window"
        style={{
          left: lerp(674, 206.5, wide),
          top: lerp(212, 171, wide) - 67 * focus,
          width: lerp(1164.8, 1507, wide),
          height: lerp(655.2, 849.4, wide) + 135 * focus,
        }}
      >
        <div
          style={{
            transformOrigin: "0 0",
            transform: `scale(${scale}) translate(${-16 * (1 - wide) - 14 * focus}px,${-68.25 * (1 - wide) - 14 * focus}px)`,
          }}
        >
          <Viewer frame={f} />
        </div>
      </div>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip name="review" frames={750}>
        <Demo />
      </Clip>
    </Reel>
  );
}
