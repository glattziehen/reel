import { useEffect } from "react";

// Only media elements play on the wall clock: a timeline's play() and an
// animation's currentTime are not media.
const timeline = { play() {}, pause() {} };
const factory = { createElement: (_tag: string) => timeline };
const off = false;

export function Footage() {
  useEffect(() => {
    timeline.play();
    factory.createElement("video").play();
    const animation = document.getAnimations()[0];
    if (animation !== undefined) animation.currentTime = 3;
    timeline.pause();
  }, []);
  return (
    <div>
      <video muted autoPlay={false} />
      <video muted autoPlay={off} />
    </div>
  );
}
