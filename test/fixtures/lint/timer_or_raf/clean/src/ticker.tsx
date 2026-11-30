import { useFrame } from "reel";

// Types and local names are not timers.
type Handle = ReturnType<typeof setTimeout>;
const schedule = { setTimeout: (run: () => void) => run() };

function after(setTimeout: (run: () => void) => void) {
  setTimeout(() => {});
}

export function Ticker() {
  const frame = useFrame();
  const handle: Handle | undefined = undefined;
  schedule.setTimeout(() => {});
  after((run) => run());
  return <p>{Math.floor(frame / 3) + (handle === undefined ? 0 : 1)}</p>;
}
