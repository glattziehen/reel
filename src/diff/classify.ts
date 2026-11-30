// Which changed pixels of one sample an edit explains. See plan: Checks,
// `reel diff`, "Comparing".
import type { Rect } from "../checks/findings.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import type { Side } from "./edits.ts";

/** Changes are located to squares of this side: fine enough for rects, cheap to classify. */
export const CELL = 8;

/** Row-major flags, one per `CELL` × `CELL` square, 1 where a pixel differs. */
export type Cells = { columns: number; rows: number; changed: Uint8Array };

/**
 * What a frame shows, as far as attributing a change needs: the visible box
 * of each clip, by `ClipInfo.id`, and every element that paints (a box, an
 * image or text), topmost first, with its innermost clip.
 */
export type Layout = {
  boxes: Record<string, Rect>;
  painters: { clipId?: string; rect: Rect }[];
};

/** A clip on one side, or the video itself (`clip` absent). */
export type Owner = { side: Side; clip?: ClipInfo };

export type SideClips = {
  clips: Map<string, ClipInfo & { depth: number }>;
  /** Changed files each edited clip shows, by id. */
  edited: Map<string, string[]>;
};

/** What `classify` needs to know about one sample beyond its pixels. */
export type Sample = {
  sides: Record<Side, SideClips>;
  /** Every change is expected: no base to compare with, or the video's length or fps changed. */
  incomparable: boolean;
  /** Something changed, so the video itself, outside every clip, is edited. */
  edited: boolean;
  /** Whether the base frame shows `clip` (the video when absent) at the working frame's local frame. */
  aligned(clip: ClipInfo | undefined): boolean;
  width: number;
  height: number;
};

export function layoutOf(probe: ProbedElement[]): Layout {
  const boxes: Record<string, Rect> = {};
  for (const element of probe) {
    // A clip's own element is the first in its clip, under an element of another clip or none.
    if (element.clipId === undefined || element.clipId in boxes) continue;
    const parent = element.parent === null ? undefined : probe[element.parent];
    if (parent?.clipId !== element.clipId) boxes[element.clipId] = element.visible;
  }
  const painters = probe
    .filter(
      (element) => element.visibility && (element.paints.length > 0 || element.words.length > 0),
    )
    .sort((a, b) => b.z - a.z)
    .map((element) => ({
      ...(element.clipId === undefined ? {} : { clipId: element.clipId }),
      rect: element.visible,
    }));
  return { boxes, painters };
}

export function indexed(clips: ClipInfo[]): Map<string, ClipInfo & { depth: number }> {
  const byId = new Map<string, ClipInfo & { depth: number }>();
  for (const clip of clips) {
    const parent = clip.parentId === null ? undefined : byId.get(clip.parentId);
    byId.set(clip.id, { ...clip, depth: parent === undefined ? 0 : parent.depth + 1 });
  }
  return byId;
}

export function everyCell(width: number, height: number): Cells {
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  return { columns, rows, changed: new Uint8Array(columns * rows).fill(1) };
}

/**
 * Sorts one sample's changed cells. A cell is expected when an edited clip
 * shown in either tree has a box touching it, or an element of an edited
 * clip paints there in either tree (the base's covers paint an edit
 * removed; elements outside every clip are the video's, edited by any
 * change). Otherwise its owner is the clip of the topmost element painting
 * at its centre in the working frame, else the deepest working clip whose
 * box holds the centre, else the video; when the base frame does not show
 * that owner at the same local frame (pairing went by another clip on
 * screen), the change cannot be told from the shift and is expected too. An
 * expected change belongs to an edited painter's clip, else to the deepest
 * edited box, else to that owner. Returns the bounding rect of each group
 * of cells with one verdict and owner.
 */
export function classify(
  cells: Cells,
  work: Layout,
  base: Layout | undefined,
  sample: Sample,
): { expected: boolean; owner: Owner; rect: Rect }[] {
  const { sides } = sample;
  const boxes = (side: Side, layout: Layout | undefined) =>
    Object.entries(layout?.boxes ?? {}).flatMap(([id, rect]) => {
      const clip = sides[side].clips.get(id);
      return clip === undefined ? [] : [{ side, clip, rect }];
    });
  const deepestFirst = (a: { clip: { depth: number } }, b: { clip: { depth: number } }) =>
    b.clip.depth - a.clip.depth;
  const shown = boxes("work", work).sort(deepestFirst);
  const editedBoxes = [...shown, ...boxes("base", base)]
    .filter((box) => sides[box.side].edited.has(box.clip.id))
    .sort(deepestFirst);
  const painters = (side: Side, layout: Layout | undefined) =>
    (layout?.painters ?? []).map(({ clipId, rect }) => {
      const clip = clipId === undefined ? undefined : sides[side].clips.get(clipId);
      const edited = clip === undefined ? sample.edited : sides[side].edited.has(clip.id);
      return { side, clip, edited, rect };
    });
  const workPainters = painters("work", work);
  const editedPainters = [...workPainters, ...painters("base", base)].filter((one) => one.edited);
  const { width, height } = sample;
  const groups = new Map<string, { expected: boolean; owner: Owner; box: number[] }>();
  for (let row = 0; row < cells.rows; row++) {
    for (let column = 0; column < cells.columns; column++) {
      if (cells.changed[row * cells.columns + column] !== 1) continue;
      const x0 = column * CELL;
      const y0 = row * CELL;
      const x1 = Math.min(x0 + CELL, width);
      const y1 = Math.min(y0 + CELL, height);
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const holds = ({ rect }: { rect: Rect }) =>
        cx >= rect.x && cx < rect.x + rect.w && cy >= rect.y && cy < rect.y + rect.h;
      // Touching, not holding the centre: a thin clip or element counts too.
      const touches = ({ rect }: { rect: Rect }) =>
        rect.x < x1 && x0 < rect.x + rect.w && rect.y < y1 && y0 < rect.y + rect.h;
      const editedPainter = editedPainters.find(touches);
      const holder = editedBoxes.find(touches);
      const painter = workPainters.find(holds);
      const clip = painter !== undefined ? painter.clip : shown.find(holds)?.clip;
      let owner: Owner = clip === undefined ? { side: "work" } : { side: "work", clip };
      if (editedPainter !== undefined) {
        owner =
          editedPainter.clip === undefined
            ? { side: editedPainter.side }
            : { side: editedPainter.side, clip: editedPainter.clip };
      } else if (holder !== undefined) owner = { side: holder.side, clip: holder.clip };
      const expected =
        sample.incomparable ||
        editedPainter !== undefined ||
        holder !== undefined ||
        !sample.aligned(owner.clip);
      const key = `${expected}\0${ownerKey(owner)}`;
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { expected, owner, box: [x0, y0, x1, y1] });
      else {
        const box = group.box;
        box[0] = Math.min(box[0]!, x0);
        box[1] = Math.min(box[1]!, y0);
        box[2] = Math.max(box[2]!, x1);
        box[3] = Math.max(box[3]!, y1);
      }
    }
  }
  return [...groups.values()].map(({ expected, owner, box: [x0, y0, x1, y1] }) => ({
    expected,
    owner,
    rect: { x: x0!, y: y0!, w: x1! - x0!, h: y1! - y0! },
  }));
}

/** Findings merge by this: a named clip is one place on both sides. */
export function ownerKey(owner: Owner): string {
  if (owner.clip === undefined) return "video";
  return owner.clip.name === undefined ? `${owner.side}#${owner.clip.id}` : `=${owner.clip.name}`;
}
