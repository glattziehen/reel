import { useEffect } from "react";

// Only media elements play on the wall clock: a timeline's play() and an
// animation's currentTime are not media.
const timeline = { play() {}, pause() {} };

export function Footage() {
  useEffect(() => {
    timeline.play();
    const animation = document.getAnimations()[0];
    if (animation !== undefined) animation.currentTime = 3;
    timeline.pause();
  }, []);
  return <video muted autoPlay={false} />;
}
