import { random } from "reel";

type Bird = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  phase: number;
  size: number;
};

function step(birds: Bird[], frame: number) {
  return birds.map((bird) => {
    const { x, y, z, vx, vy, vz, phase } = bird;
    let dx = 0,
      dy = 0,
      dz = 0,
      neighbours = 0;
    for (const other of birds) {
      const a = other.x - x,
        b = other.y - y,
        c = other.z - z;
      const d2 = a * a + b * b + c * c;
      if (other === bird || d2 > 78 * 78) continue;
      neighbours++;
      // Separation is in world space. Two birds can share a silhouette.
      const distance = Math.sqrt(d2);
      const pull = 0.0014 - (0.19 * Math.max(0, 37 - distance)) / distance;
      dx += a * pull + (other.vx - vx) * 0.16;
      dy += b * pull + (other.vy - vy) * 0.16;
      dz += c * pull + (other.vz - vz) * 0.16;
    }
    const weight = 1 / Math.max(1, neighbours);
    // A turn travels from the leaders to the tail. Birds also bank in depth.
    const turn = frame * 0.044 - x * 0.009 + z * 0.014;
    const nextX = 0.93 * vx + dx * weight + 0.047 * Math.sin(phase + frame * 0.05) - z * 0.0008;
    const nextY =
      0.91 * vy +
      dy * weight +
      0.075 * Math.cos(turn) +
      0.037 * Math.sin(phase + frame * 0.07) -
      y * 0.0007;
    const nextZ = 0.93 * vz + dz * weight + 0.063 * Math.sin(turn) - z * 0.0006;
    return { ...bird, x: x + nextX, y: y + nextY, z: z + nextZ, vx: nextX, vy: nextY, vz: nextZ };
  });
}

// Pre-roll the flock, then keep snapshots so a seek needs no earlier frames.
function simulate() {
  let birds = Array.from({ length: 100 }, (_, i) => {
    const u = random(i + 11) * 2 - 1;
    const radius = Math.sqrt((1 - u * u) * random(i + 222));
    const angle = random(i + 619) * 2 * Math.PI;
    return {
      x: u * 208,
      y: radius * Math.sin(angle) * 96 + u * 32,
      z: radius * Math.cos(angle) * 132,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 0.55 + random(i + 53) * 0.34,
      phase: random(i + 81) * Math.PI * 2,
    };
  });
  const frames: Bird[][] = [];
  for (let f = -36; f <= 270; f++) {
    birds = step(birds, f);
    if (f >= 0) frames.push([...birds].sort((a, b) => a.z - b.z));
  }
  return frames;
}

export const flock = simulate();
