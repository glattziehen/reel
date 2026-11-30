import { useEffect, useRef } from "react";

// A `ref` here is not the `ref` another component passes to a <video>.
const player = { current: { play() {} } };

export function Other() {
  useEffect(() => player.current.play(), []);
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref} />;
}

export function Footage() {
  const ref = useRef(null);
  return <video muted ref={ref} />;
}
