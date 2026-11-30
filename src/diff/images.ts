// The before/after images of `reel diff`'s findings.
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "../browser/pool.ts";
import type { Rect } from "../checks/findings.ts";
import { withLock } from "../media/lock.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";

/** Where `reel diff` writes its images, relative to the project root. */
export const DIFF_DIR = ".reel/diff";

/** The before/after image of `findings[finding]`, at the sampled `frame` where its change is largest. */
export type DiffImage = { finding: number; frame: number; path: string };

/** One image to draw: a finding's sample, its rect, and both frames (no base frame: nothing to compare). */
export type Picture = {
  code: string;
  frame: number;
  rect: Rect;
  before: Buffer | undefined;
  after: Buffer;
};

/**
 * One image per finding in `.reel/diff/`: the base frame and the working
 * frame side by side, the rect outlined. The images are written into a
 * staging directory and published together under a lock, replacing an
 * earlier run's, so two runs never leave a mix of both or delete each
 * other's half-written images: the last to finish wins whole.
 */
export async function writeImages(
  root: string,
  pool: Pool,
  pictures: Picture[],
  rev: string,
): Promise<DiffImage[]> {
  const dir = join(root, DIFF_DIR);
  await mkdir(dir, { recursive: true });
  const digits = String(pictures.length).length;
  const name = (index: number) => `diff-${String(index + 1).padStart(digits, "0")}.png`;
  const staging = await makeTempDir(".diff-", dir);
  try {
    const { width, height } = pool.info;
    const items = pictures.map((picture, finding) => ({ ...picture, finding }));
    const images = await pool.map(items, async (session, item): Promise<DiffImage> => {
      const { html, width: sheet } = sideBySide(item, { width, height }, [
        `before: ${rev}`,
        `after: working tree, f${item.frame}, ${item.code}`,
      ]);
      await writeFile(join(staging, name(item.finding)), await session.screenshotHtml(html, sheet));
      return { finding: item.finding, frame: item.frame, path: join(dir, name(item.finding)) };
    });
    const lock = { timeoutMs: 60_000, holder: "another reel diff of this project" };
    await withLock(join(dir, ".lock"), lock, async () => {
      const old = (await readdir(dir)).filter((file) => /^diff-\d+\.png$/.test(file));
      await Promise.all(old.map((file) => rm(join(dir, file), { force: true })));
      for (const image of images) await rename(join(staging, name(image.finding)), image.path);
    });
    return images;
  } finally {
    await removeTempDir(staging);
  }
}

/** Two panels at most 800 px wide each; the rect is outlined on both. */
function sideBySide(
  { before, after, rect }: Picture,
  { width, height }: { width: number; height: number },
  labels: [string, string],
): { html: string; width: number } {
  const panel = Math.min(width, 800);
  const scale = panel / width;
  const panelHeight = Math.round(height * scale);
  const outline = `<div style="position:absolute;left:${rect.x * scale - 2}px;top:${rect.y * scale - 2}px;width:${rect.w * scale}px;height:${rect.h * scale}px;border:2px solid #ff2d55"></div>`;
  const picture = (png: Buffer | undefined) =>
    png === undefined
      ? `<div style="width:${panel}px;height:${panelHeight}px;display:grid;place-items:center;background:#333">nothing to compare</div>`
      : `<img src="data:image/png;base64,${png.toString("base64")}" style="display:block;width:${panel}px;height:${panelHeight}px">`;
  const figure = (png: Buffer | undefined, label: string) =>
    `<figure style="margin:0"><figcaption style="height:22px;white-space:nowrap;overflow:hidden">${escapeHtml(label)}</figcaption><div style="position:relative">${picture(png)}${outline}</div></figure>`;
  return {
    html: `<!doctype html><body style="margin:0;padding:10px;background:#111;color:#eee;font:14px sans-serif;display:flex;gap:10px">${figure(before, labels[0])}${figure(after, labels[1])}</body>`,
    width: panel * 2 + 30,
  };
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}
