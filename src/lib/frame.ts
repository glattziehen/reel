import { createContext, useContext, useSyncExternalStore } from "react";

/**
 * The video's frame, which the page runtime sets. Components do not read it
 * through context: each clip and `useFrame` subscribes and derives its own
 * frame, so a seek renders only what that frame changes.
 */
export const videoFrame = {
  value: 0,
  listeners: new Set<() => void>(),
  set(frame: number): void {
    if (frame === videoFrame.value) return;
    videoFrame.value = frame;
    for (const listener of videoFrame.listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    videoFrame.listeners.add(listener);
    return () => videoFrame.listeners.delete(listener);
  },
};

/** The frame of the enclosing clip, computed from the video's on demand. */
export type FrameSource = { get(): number };

const root: FrameSource = { get: () => videoFrame.value };

export const FrameContext = createContext<FrameSource>(root);

export type ReelInfo = { width: number; height: number; fps: number; frames: number };

export const ReelContext = createContext<ReelInfo | null>(null);

/** The current frame: 0 at the enclosing clip's first frame; the video's frame outside any clip. */
export function useFrame(): number {
  return useSyncExternalStore(videoFrame.subscribe, useContext(FrameContext).get);
}

/** The video's size, frame rate and length in frames. */
export function useReel(): ReelInfo {
  const info = useContext(ReelContext);
  if (info === null) throw new Error("useReel() must be called inside <Reel>");
  return info;
}
