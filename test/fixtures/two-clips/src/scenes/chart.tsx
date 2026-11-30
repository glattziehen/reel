import { useEffect, useRef } from "react";
import { random, useFrame, useReel } from "reel";

// Bars drawn on a canvas in an effect: seek must leave them drawn.
export function Chart() {
  const frame = useFrame();
  const { width, height } = useReel();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current!.getContext("2d")!;
    context.fillStyle = "#0b1020";
    context.fillRect(0, 0, width, height);
    for (let i = 0; i < 8; i++) {
      const grow = Math.min(1, frame / 20);
      const bar = (0.2 + 0.7 * random(i)) * (height - 20) * grow;
      context.fillStyle = `hsl(${i * 40} 70% 60%)`;
      context.fillRect(10 + i * 38, height - 10 - bar, 28, bar);
    }
  }, [frame, width, height]);
  return <canvas ref={canvas} width={width} height={height} />;
}
