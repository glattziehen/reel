import { useEffect, useRef } from "react";

export function Footage() {
  const video = useRef<HTMLVideoElement>(null);
  const plain = useRef(null);
  useEffect(() => {
    video.current?.play(); // expect
    video.current!.currentTime = 2; // expect
    document.querySelector("video")?.pause(); // expect
    new Audio().play(); // expect
    const music = document.getElementById("music") as HTMLAudioElement;
    music.play(); // expect
  }, []);
  return (
    <div>
      <video ref={video} muted autoPlay /> {/* expect */}
      <video ref={plain} muted />
      <audio id="music" />
      <video muted ref={(element) => element?.play()} /> {/* expect */}
    </div>
  );
}
