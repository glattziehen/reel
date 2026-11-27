// Contact sheets: HTML grids of captured frames, each labelled, screenshotted
// in a session's browser. Limits are in the plan (Interfaces: CLI, how
// `snapshot` works): vision models shrink large images, so every sheet stays
// within a pixel budget for any frame shape, and a long video gets more
// sheets, never smaller tiles.

export type Tile = { image: Buffer; label: string; mark?: boolean };

/** A row with a heading, used by the cut strip: one row per cut. */
export type Row = { heading?: string; tiles: Tile[] };

export type SheetKind = "modules" | "cuts" | "phone";

export type Sheet = {
  kind: SheetKind;
  title: string;
  /** Displayed tile size in CSS pixels; images are scaled to it. */
  tile: { width: number; height: number };
  columns: number;
  rows: Row[];
};

/** Largest sheet, in pixels: near what a vision model takes without shrinking much. */
export const SHEET_BUDGET = 1_800_000;

/** Tile area per kind; the phone sheet's tiles are 360 px wide whatever the frame. */
const TILE_AREA = { modules: 800 * 450, cuts: 320 * 180 } as const;
const PHONE_WIDTH = 360;
/** Frames in a cut strip: −0.2 s, −1 frame, the cut, +1 frame, +0.2 s. */
const STRIP = 5;
const MAX_GRID = 8;

// Every height on the sheet is fixed, so `sheetSize` is exact.
const PAD = 16;
const GAP = 12;
const LINE = 20;
const TITLE = 24;
/** Two lines of label under each tile, after 4 px of space. */
const CAPTION = 4 + 2 * LINE;
/** Two lines of cut heading over each strip, then 6 px of space. */
const HEADING = 2 * LINE + 6;

/** Scale at which frames of a `width` × `height` canvas are captured for a sheet kind. */
export function captureScale(kind: "modules" | "cuts", width: number, height: number): number {
  return Math.min(1, Math.sqrt(TILE_AREA[kind] / (width * height)));
}

function tileSize(kind: SheetKind, width: number, height: number) {
  const scale = kind === "phone" ? PHONE_WIDTH / width : captureScale(kind, width, height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Pixel size of a sheet with `columns` × `rows` tiles of `tile`; cut strips add a heading per row. */
export function sheetSize(
  kind: SheetKind,
  tile: { width: number; height: number },
  columns: number,
  rows: number,
): { width: number; height: number } {
  return {
    width: 2 * PAD + columns * tile.width + (columns - 1) * GAP,
    height:
      2 * PAD +
      TITLE +
      GAP +
      rows * (tile.height + CAPTION + (kind === "cuts" ? HEADING : 0)) +
      (rows - 1) * GAP,
  };
}

/**
 * The grid with the most tiles that fits `SHEET_BUDGET`, the squarest of
 * those; a cut strip is always one row of five per cut. At least one tile.
 */
export function layout(kind: SheetKind, width: number, height: number) {
  const tile = tileSize(kind, width, height);
  let best = { tile, columns: kind === "cuts" ? STRIP : 1, rows: 1, score: [0, 0] };
  for (let columns = 1; columns <= MAX_GRID; columns++) {
    if (kind === "cuts" && columns !== STRIP) continue;
    for (let rows = 1; rows <= MAX_GRID; rows++) {
      const size = sheetSize(kind, tile, columns, rows);
      if (size.width * size.height > SHEET_BUDGET) continue;
      const squareness = -Math.abs(Math.log(size.width / size.height));
      const score = [kind === "cuts" ? rows : columns * rows, squareness];
      if (
        score[0]! > best.score[0]! ||
        (score[0] === best.score[0] && score[1]! > best.score[1]!)
      ) {
        best = { tile, columns, rows, score };
      }
    }
  }
  return { tile: best.tile, columns: best.columns, rows: best.rows };
}

/**
 * Lays tiles out as sheets for a frame of `size`: modules and phone sheets
 * fill a grid in reading order; the cut strip takes `rows`, one per cut.
 */
export function paginate(
  kind: SheetKind,
  title: string,
  size: { width: number; height: number },
  rows: Row[],
): Sheet[] {
  const { tile, columns, rows: perSheet } = layout(kind, size.width, size.height);
  const grid: Row[] =
    kind === "cuts"
      ? rows
      : chunk(
          rows.flatMap((row) => row.tiles),
          columns,
        ).map((tiles) => ({ tiles }));
  const pages = chunk(grid, perSheet);
  return pages.map((page, index) => ({
    kind,
    title: `${title} · sheet ${index + 1} of ${pages.length}`,
    tile,
    columns,
    rows: page,
  }));
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** CSS width of the page that holds `sheet`. */
export function sheetWidth(sheet: Sheet): number {
  return sheetSize(sheet.kind, sheet.tile, sheet.columns, sheet.rows.length).width;
}

export function sheetHtml(sheet: Sheet): string {
  const { width, height } = sheet.tile;
  const rows = sheet.rows.map((row) => {
    const heading = row.heading === undefined ? "" : `<h2>${escape(row.heading)}</h2>`;
    const tiles = row.tiles.map(
      (tile) =>
        `<figure${tile.mark === true ? ' class="mark"' : ""}><img src="data:image/png;base64,${tile.image.toString("base64")}"><figcaption>${escape(tile.label)}</figcaption></figure>`,
    );
    return `<section>${heading}<div class="grid">${tiles.join("")}</div></section>`;
  });
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
html, body { margin: 0; background: #18181b; color: #f4f4f5; }
body { padding: ${PAD}px; font: 16px/${LINE}px ui-monospace, "DejaVu Sans Mono", monospace; }
h1 { margin: 0 0 ${GAP}px; height: ${TITLE}px; font-size: 18px; line-height: ${TITLE}px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
h2 { margin: 0 0 6px; height: ${2 * LINE}px; font-size: 16px; color: #fbbf24; overflow: hidden; overflow-wrap: anywhere; }
section + section { margin-top: ${GAP}px; }
.grid { display: grid; grid-template-columns: repeat(${sheet.columns}, ${width}px); gap: ${GAP}px; }
figure { margin: 0; }
img { display: block; width: ${width}px; height: ${height}px; outline: 1px solid #52525b; outline-offset: -1px; }
.mark img { outline: 3px solid #fbbf24; outline-offset: -3px; }
figcaption { box-sizing: border-box; height: ${CAPTION}px; padding-top: 4px; overflow: hidden; overflow-wrap: anywhere; }
</style></head><body><h1>${escape(sheet.title)}</h1>${rows.join("")}</body></html>
`;
}

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
