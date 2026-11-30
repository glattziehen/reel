import { useFrame } from "reel";

const { now } = performance; // expect

export function Clock() {
  const frame = useFrame();
  const started = Date.now(); // expect
  const today = new Date(); // expect
  const stamp = Date(); // expect
  const jitter = Math.random(); // expect
  const timing = window.performance;
  const elapsed = timing.now(); // expect
  const random = globalThis["Math"]["random"]; // expect
  return <p>{frame + started + today.getTime() + stamp + jitter + now() + elapsed + random()}</p>;
}
