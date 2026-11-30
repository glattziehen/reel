import { mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withPool } from "../browser/pool.ts";
import type { VideoInfo } from "../browser/session.ts";
import type { Finding } from "../checks/findings.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { captureScale, paginate, sheetHtml, sheetWidth } from "./sheets.ts";

export type FramesOptions = {
  /** Frames of the video to show. */
  at: number[];
  /** Output directory; default `.reel/frames/` in the project. */
  output?: string;
  workers: number;
};

export type FramesResult = {
  /** Absolute paths of the images written. */
  sheets: string[];
  frames: number[];
  findings: Finding[];
};

/**
 * Captures the frames `at`: one frame is written at full size as
 * `frame-<n>.png`, several as labelled contact sheets `sheet-<i>.png`.
 * Files are written into a staging directory and moved into place only when
 * all of them were written, so a failed run leaves nothing behind.
 */
export async function captureFrames(root: string, options: FramesOptions): Promise<FramesResult> {
  const output = resolve(options.output ?? join(root, ".reel", "frames"));
  const frames = [...new Set(options.at)].sort((a, b) => a - b);
  await mkdir(output, { recursive: true });
  const staging = await makeTempDir(".staging-", output);
  try {
    const workers = Math.min(options.workers, frames.length);
    const written = await withPool(root, { workers, scale: 1 }, async (pool) => {
      const { info } = pool;
      const beyond = frames.filter((frame) => frame >= info.frames);
      if (beyond.length > 0) {
        throw new Error(`--at ${beyond.join(",")} lies past the last frame, ${info.frames - 1}`);
      }
      const scale = frames.length === 1 ? 1 : captureScale(info.width, info.height);
      const images = await pool.map(frames, (session, frame, signal) =>
        session.capture(frame, signal, scale),
      );
      if (frames.length === 1) {
        const name = `frame-${frames[0]}.png`;
        await writeFile(join(staging, name), images[0]!);
        return { names: [name], findings: pool.findings() };
      }
      const tiles = frames.map((frame, i) => ({ image: images[i]!, label: label(frame, info) }));
      const sheets = paginate(`frames ${frames.join(", ")}`, info, tiles);
      const names: string[] = [];
      // One browser draws every sheet: there are few, and each is one screenshot.
      await pool.map([0], async (session) => {
        for (const [index, sheet] of sheets.entries()) {
          const name = `sheet-${index + 1}.png`;
          await writeFile(
            join(staging, name),
            await session.screenshotHtml(sheetHtml(sheet), sheetWidth(sheet)),
          );
          names.push(name);
        }
      });
      return { names, findings: pool.findings() };
    });
    for (const name of written.names) await rename(join(staging, name), join(output, name));
    return {
      sheets: written.names.map((name) => join(output, name)),
      frames,
      findings: written.findings,
    };
  } finally {
    await removeTempDir(staging);
  }
}

/** `f45 · 1.50s · intro`: the frame, its time, and the named clips showing it. */
export function label(frame: number, info: Pick<VideoInfo, "fps" | "clips">): string {
  const byId = new Map(info.clips.map((clip) => [clip.id, clip]));
  const showing = info.clips.filter((clip) => {
    for (let one: typeof clip | undefined = clip; one !== undefined;) {
      if (frame < one.start || frame >= one.start + one.frames) return false;
      one = one.parentId === null ? undefined : byId.get(one.parentId);
    }
    return clip.name !== undefined;
  });
  return [
    `f${frame}`,
    `${(frame / info.fps).toFixed(2)}s`,
    ...showing.map((clip) => clip.name!),
  ].join(" · ");
}
