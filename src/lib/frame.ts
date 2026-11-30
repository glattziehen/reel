import { createContext, useContext } from "react";

/** The current frame, counted from the enclosing clip's first frame. */
export const FrameContext = createContext(0);

export type ReelInfo = { width: number; height: number; fps: number; frames: number };

export const ReelContext = createContext<ReelInfo | null>(null);

/** The current frame: 0 at the enclosing clip's first frame; the video's frame outside any clip. */
export function useFrame(): number {
  return useContext(FrameContext);
}

/** The video's size, frame rate and length in frames. */
export function useReel(): ReelInfo {
  const info = useContext(ReelContext);
  if (info === null) throw new Error("useReel() must be called inside <Reel>");
  return info;
}
