import { ease, lerp, progress } from "reel";
import { Sunrise } from "../paint/sunrise";

const note = "Move the title down to the lake.";
const play = 184;
const pause = play + 60;
const select = 308;
const submit = 434;
const replay = 646;

function Pointer({ frame }: { frame: number }) {
  const move = (start: number, end: number) => progress(frame, start, end, ease.inOut);
  const grab = move(100, 125);
  const drag = move(130, 155);
  const button = move(159, 180);
  const title = move(256, 297);
  const send = move(400, 427);
  const x = lerp(340, 550, grab) - ((1068 * 42) / 180) * (drag - button) - 340 * title + 201 * send;
  const y = 445 + 116 * grab - 35 * button - 334 * title + 173 * send;
  const click = Math.max(
    ...[130, play, pause, select, submit].map((at) => 1 - Math.abs(frame - at) / 7),
    0,
  );
  return (
    <div style={{ left: x, top: y, opacity: move(96, 107) - move(438, 452) }}>
      {click > 0 && (
        <div className="pulse" style={{ opacity: click, scale: String(1.7 - click) }} />
      )}
      <svg
        width="32"
        height="38"
        viewBox="0 0 32 38"
        style={{
          filter: "drop-shadow(0 2px 2px #0005)",
          transformOrigin: "top left",
          scale: String(1 - click * 0.2),
        }}
      >
        <path
          d="M2 2L29 21L17 22L12 34Z"
          fill="#14171f"
          stroke="white"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function Viewer({ frame: f }: { frame: number }) {
  const playing = (f >= play && f < pause) || (f >= replay && f < replay + 71);
  const time =
    Math.min(f, 90) -
    Math.round(42 * progress(f, 130, 155, ease.inOut)) +
    Math.min(60, Math.max(0, f - play)) +
    Math.min(71, Math.max(0, f - replay));
  const saved = f >= submit;
  const open = f >= select && !saved;
  const edit = progress(f, 590, 617, ease.inOut);
  const t = time / 179;
  // Viewer screenshots are at 3x. Keep interactions in the original CSS pixels.
  return (
    <div className="viewer">
      <img src="/viewer.png" alt="" width="1100" />
      <div className="painting">
        <Sunrise id="sky" t={t} drift={t} />
        <h1 style={{ top: lerp(93, 293, edit), left: lerp(68, 282, edit) }}>Daybreak</h1>
      </div>
      <div className="clock" data-allow="text_too_small">
        {time} / 179　 0:0{(time / 30).toFixed(2)} / 0:06.00
      </div>
      <svg
        style={{ position: "absolute", left: 540, top: 516 }}
        width="20"
        height="20"
        fill="white"
      >
        <path d={playing ? "M4 3h4v14H4zM12 3h4v14h-4z" : "M4 2Q4 1 6 2L18 10L6 18Q4 19 4 17Z"} />
      </svg>
      <div className="playhead" style={{ left: 15 + (1068 * time) / 180 }} />
      {f >= 290 && !saved && (
        <div
          className="selection"
          style={{
            borderStyle: open ? "solid" : "dashed",
            background: open ? "#155dfc18" : "transparent",
          }}
        />
      )}
      {open && (
        <div className="comment">
          <img src="/comment.png" alt="" width="381" />
          <div className="note">
            {note.slice(0, Math.floor(progress(f, 326, 383) * note.length))}
            <i />
          </div>
        </div>
      )}
      {saved && (
        <>
          <img src="/notes.png" alt="" width="340" style={{ left: 760, top: 49 }} />
          {time === 108 && !playing && (
            <div className="mark" data-allow="text_too_small">
              1
            </div>
          )}
        </>
      )}
      <Pointer frame={f} />
    </div>
  );
}
