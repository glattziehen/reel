import { random, useFrame } from "reel";

// A local named like the global is not the global.
const performance = { now: () => 1 };

export function Clock() {
  const frame = useFrame();
  const launch = new Date(2024, 0, 1);
  const utc = Date.UTC(2024, 0, 1);
  return <p>{frame + launch.getTime() + utc + random(frame) + performance.now()}</p>;
}

// A class expression's own name, inside its body, is not the global Date.
export const Stamp = class Date {
  make() {
    return new Date();
  }
};
