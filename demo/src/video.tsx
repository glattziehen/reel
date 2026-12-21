import { Sunrise } from "./paint/sunrise";
import { Strip } from "./scenes/strip";
import { Flock } from "./paint/birds";
import { Clip, Montage, Reel, ease, lerp, progress, useFrame } from "reel";
import { Filters } from "./paint/filters";
import { Viewer, Selection, replay } from "./scenes/viewer";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

function Wordmark() {
  return (
    <>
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
    </>
  );
}

function Intro() {
  const frame = useFrame();
  const move = progress(frame, 67, 89, ease.inOut);
  return (
    <div className="demo">
      <div
        className="brand end"
        style={{
          transform: `translate(calc((50% - 874px) * ${move}), calc((50% - 480px) * ${move})) scale(${lerp(4, 1, move)})`,
        }}
      >
        <Wordmark />
      </div>
      <h2 className="tagline" style={{ opacity: 1 - progress(frame, 60, 74) }}>
        Make videos with <b>your coding agent.</b>
      </h2>
    </div>
  );
}

function Opening() {
  const f = useFrame();
  return (
    <div className="demo">
      <div className="brand">
        <Wordmark />
      </div>
      <section className="copy opening">
        <h2>
          Your agent
          <br />
          writes <b>code.</b>
        </h2>
        <code className="example">
          {[
            "<Scene>",
            "  <Sky />",
            "  <Sun y={rise(frame)} />",
            "  <Birds count={3} />",
            "</Scene>",
          ].map((line, i) => (
            <span key={line} style={{ opacity: progress(f, 8 + i * 4, 18 + i * 4, ease.out) }}>
              {i === 2 ? <b>{line}</b> : line}
            </span>
          ))}
        </code>
      </section>
      <div className="window opening-art">
        <Sunrise id="opening" count={3} t={f / 179} />
      </div>
    </div>
  );
}

const fadeStart = replay + 122;
const reviewEnd = fadeStart + 18;

function Review() {
  const f = useFrame() + 90;
  const move = (a: number, b: number) => progress(f, a, b, ease.inOut);
  const wide = move(90, 111) - move(252, 285) + move(439, 465) - move(512, 541);
  const focus = move(252, 285) - move(439, 465);
  const scale = 1.6 - 0.23 * wide + 0.74 * focus;
  const chapters = [
    {
      start: 90,
      title: (
        <>
          Pause to comment on <b>any frame.</b>
        </>
      ),
    },
    {
      start: 275,
      title: (
        <>
          Or comment on
          <br />
          <b>a single element.</b>
        </>
      ),
      detail: (
        <>
          Each frame is a web page.
          <br />
          Click what needs to change.
        </>
      ),
    },
    {
      start: 443,
      title: (
        <>
          You see your agent’s edits <b>live in the preview.</b>
        </>
      ),
    },
    {
      start: 540,
      title: (
        <>
          Ready to share?
          <br />
          <b>Render an MP4.</b>
        </>
      ),
      detail: <code>reel render</code>,
    },
  ];
  const index = chapters.findLastIndex((c) => f >= c.start);
  const { start, title, detail } = chapters[index];
  const full = detail === undefined;
  const show =
    move(start, start + 13) -
    move((chapters[index + 1]?.start ?? 800) - 10, chapters[index + 1]?.start ?? 800);
  return (
    <>
      <div className="demo">
        <div className="brand">
          <Wordmark />
        </div>
        <section
          className={full ? "banner" : "copy"}
          style={{
            top: start === 540 ? 460 : undefined,
            opacity: show,
            transform: `translateY(${(1 - show) * 18}px)`,
          }}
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
              transform: `scale(${scale}) translate(${-16 * (1 - wide) - 125 * focus}px,${-68.25 * (1 - wide) - 14 * focus}px)`,
            }}
          >
            <Viewer frame={f} />
          </div>
          <Selection frame={f} />
        </div>
      </div>
      {f >= fadeStart && (
        <div style={{ opacity: move(fadeStart, reviewEnd) }}>
          <Finale flight={f - fadeStart} />
        </div>
      )}
    </>
  );
}

function Finale({ flight }: { flight?: number }) {
  const frame = useFrame();
  const f = flight ?? frame + 18;
  const reveal = progress(f, 0, 18, ease.out);
  return (
    <div className="demo">
      <div
        className="brand end"
        style={{ opacity: reveal, transform: "scale(" + lerp(3.55, 4, reveal) + ")" }}
      >
        <Wordmark />
      </div>
      <div className="credit" style={{ opacity: progress(f, 59, 77, ease.out) }}>
        made with
      </div>
      <h2 className="tagline" style={{ opacity: progress(f, 57, 77, ease.out) }}>
        Collaborate on videos with <b>your coding agent</b>
      </h2>
    </div>
  );
}

// Once playback resumes, the flock can fly beyond the painting's edges.
function Flyout() {
  const frame = useFrame() - (90 + 135 + 138 + replay - 90);
  if (frame < 0) return null;
  return (
    <svg
      width="1920"
      height="1080"
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <g transform="translate(674 212) scale(1.456)">
        <Flock frame={frame} />
      </g>
    </svg>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Filters />
      <Montage>
        <Clip name="intro" frames={90}>
          <Intro />
        </Clip>
        <Clip name="code" frames={135}>
          <Opening />
        </Clip>
        <Clip name="frames" frames={138}>
          <div className="demo">
            <div className="brand">
              <Wordmark />
            </div>
            <Strip />
          </div>
        </Clip>
        <Clip name="review" frames={reviewEnd - 90}>
          <Review />
        </Clip>
        <Clip name="finale" frames={129}>
          <Finale />
        </Clip>
      </Montage>
      <Flyout />
    </Reel>
  );
}
