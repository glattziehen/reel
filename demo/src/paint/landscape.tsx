import { useLayoutEffect, useRef } from "react";
import { random } from "reel";

// The shoreline never moves. Share one painting across every sample of the sunrise.
let shore: HTMLCanvasElement | undefined;
function paint() {
  const layer = document.createElement("canvas");
  layer.width = 2400;
  layer.height = 1350;
  const ctx = layer.getContext("2d")!;
  ctx.scale(3, 3);
  let seed = 127;
  const rand = () => random(seed++);
  const pick = (palette: string[]) => palette[Math.floor(rand() * palette.length)]!;
  // A broken bundle of bristles, each running out of pigment at a different point.
  function stroke(x: number, y: number, dx: number, dy: number, w: number, color: string) {
    const length = Math.hypot(dx, dy) || 1;
    ctx.strokeStyle = color;
    const bend = (rand() - 0.5) * w * 0.6;
    for (let i = 0; i < 10; i++) {
      const offset = (i - 4.5) * w * 0.1;
      const a = x - (offset * dy) / length,
        b = y + (offset * dx) / length;
      const start = rand() * 0.16,
        end = 0.78 + rand() * 0.32;
      ctx.lineWidth = w * (0.08 + rand() * 0.18);
      ctx.globalAlpha = 0.38 + rand() * 0.57;
      ctx.beginPath();
      ctx.moveTo(a + dx * start, b + dy * start);
      ctx.quadraticCurveTo(a + dx * 0.5, b + dy * 0.5 + bend, a + dx * end, b + dy * end);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function mass(d: string, color: string) {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(d));
  }
  const shade = ["#1d3344", "#293d51", "#324e54", "#24354a"];
  const light = ["#8e925d", "#c0a266", "#5e7659", "#778354"];
  function pine(x: number, y: number, h: number) {
    const lean = (rand() - 0.5) * h * 0.11;
    stroke(x, y, lean, -h, h * 0.031, "#372c3c");
    stroke(x + h * 0.009, y, lean, -h * 0.83, h * 0.013, "#cd8469");
    for (let i = 0; i < 38; i++) {
      const t = 0.04 + i * 0.021;
      const side = i % 2 ? 1 : -1;
      const a = x + lean * (1 - t),
        b = y - h * (1 - t);
      const width = side * h * (0.035 + t * 0.24) * (0.38 + rand() * 0.72);
      const drop = h * (0.035 + rand() * 0.084);
      stroke(a, b, width, drop, h * (0.04 + rand() * 0.05), pick(shade));
      for (let j = 0; j < 4; j++) {
        const p = rand();
        const sun = rand() < (side === 1 ? 0.44 : 0.15);
        stroke(
          a + p * width,
          b + p * drop,
          width * 0.35,
          -h * rand() * 0.047,
          h * (0.018 + rand() * 0.037),
          sun ? pick(light) : pick(shade),
        );
      }
    }
  }
  mass(
    "M0 224 L97 248 166 232 227 260 290 207 348 256 376 238 457 285 530 306H0Z M570 306L671 246 713 264 800 201V306Z",
    "#a37074",
  );
  for (const [x, y, side] of [
    [166, 232, 1],
    [166, 232, -1],
    [290, 207, -1],
    [290, 207, 1],
    [376, 238, 1],
    [671, 246, 1],
    [671, 246, -1],
    [800, 201, -1],
  ] as const) {
    for (let i = 0; i < 140; i++) {
      const p = rand() * (300 - y),
        dx = (rand() * 0.8 + 0.28) * side;
      stroke(
        x + p * dx,
        y + p,
        dx * 21,
        Math.min(301 - y - p, rand() * 22),
        2 + rand() * 9,
        pick(side === 1 ? ["#805777", "#9c6671", "#795972"] : ["#ecb090", "#c98578", "#d89378"]),
      );
    }
  }
  mass("M0 255L153 259 241 282 316 271 428 306H0Z M612 306L800 246V306Z", "#56536a");
  for (let i = 0; i < 480; i++) {
    const x = rand() * 800;
    const y = 306 - Math.max(0, Math.abs(x - 542) - 103) * 0.135;
    if (y < 302)
      stroke(
        x,
        y + 3,
        rand() * 3 - 1,
        -rand() * 11,
        rand() * 4 + 1,
        pick(["#665469", "#594f66", "#806478"]),
      );
  }
  mass("M0 280Q96 240 180 294L265 312 316 326 365 329H0Z M800 271L655 332 800 340Z", "#324453");
  for (let i = 0; i < 230; i++) {
    const x = rand() * 800;
    if (x < 304 || x > 696) {
      const y = x < 304 ? 286 + x * 0.136 : 322 - (x - 696) * 0.36;
      stroke(x, y, rand() * 4 - 2, -(rand() * 32 + 6), rand() * 6 + 2, pick(shade));
    }
  }
  mass("M0 316L139 340 226 384 382 415 462 450H0Z M800 335L728 381 621 450H800Z", "#343448");
  for (const [x, y, h] of [
    [15, 336, 165],
    [50, 345, 96],
    [118, 360, 122],
    [145, 366, 80],
    [184, 380, 103],
    [217, 386, 59],
    [782, 370, 208],
    [745, 389, 126],
    [716, 411, 83],
    [71, 353, 155],
    [155, 374, 65],
  ] as const)
    pine(x, y, h);
  for (let i = 0; i < 1400; i++) {
    const x = rand() * 800;
    const y = x < 500 ? 315 + x * 0.3 : 434 - (x - 650) * 0.67;
    if (x > 445 && x < 650) continue;
    const depth = rand() * (459 - y);
    stroke(
      x,
      y + depth,
      5 + rand() * 31,
      rand() * 9 - 5,
      rand() * 9 + 2,
      pick(depth < 24 ? ["#cf8663", "#a25849", "#efb579", "#79515a", "#b97457"] : shade),
    );
  }
  return layer;
}

export function Landscape({ t }: { t: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    shore ??= paint();
    const ctx = ref.current!.getContext("2d")!;
    ctx.clearRect(0, 0, 2400, 1350);
    ctx.drawImage(shore, 0, 0);
  }, []);
  return (
    <canvas
      ref={ref}
      width={2400}
      height={1350}
      style={{
        position: "absolute",
        pointerEvents: "none",
        inset: 0,
        width: "100%",
        height: "100%",
        filter: `brightness(${0.64 + 0.36 * t})`,
      }}
    />
  );
}
