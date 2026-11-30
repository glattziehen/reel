// Contact sheets: HTML grids of captured frames, each labelled, screenshotted
// in a session's browser. Vision models shrink large images, so every sheet
// stays within a pixel budget for any frame shape, and more frames get more
// sheets, never smaller tiles.

export type Tile = { image: Buffer; label: string };

export type Sheet = {
  title: string;
  /** Displayed tile size in CSS pixels; images are scaled to it. */
  tile: { width: number; height: number };
  columns: number;
  rows: Tile[][];
};

/** Largest sheet, in pixels: near what a vision model takes without shrinking much. */
export const SHEET_BUDGET = 1_800_000;

const TILE_AREA = 800 * 450;
const MAX_GRID = 8;

// Every height on the sheet is fixed, so `sheetSize` is exact.
const PAD = 16;
const GAP = 12;
const LINE = 20;
const TITLE = 24;
/** Two lines of label under each tile, after 4 px of space. */
const CAPTION = 4 + 2 * LINE;

/** Scale at which frames of a `width` × `height` canvas are captured for a sheet. */
export function captureScale(width: number, height: number): number {
  return Math.min(1, Math.sqrt(TILE_AREA / (width * height)));
}

/** Pixel size of a sheet with `columns` × `rows` tiles of `tile`. */
export function sheetSize(
  tile: { width: number; height: number },
  columns: number,
  rows: number,
): { width: number; height: number } {
  return {
    width: 2 * PAD + columns * tile.width + (columns - 1) * GAP,
    height: 2 * PAD + TITLE + GAP + rows * (tile.height + CAPTION) + (rows - 1) * GAP,
  };
}

/** The grid with the most tiles that fits `SHEET_BUDGET`, the squarest of those. At least one tile. */
export function layout(width: number, height: number) {
  const scale = captureScale(width, height);
  const tile = { width: Math.round(width * scale), height: Math.round(height * scale) };
  let best = { tile, columns: 1, rows: 1, score: [0, 0] };
  for (let columns = 1; columns <= MAX_GRID; columns++) {
    for (let rows = 1; rows <= MAX_GRID; rows++) {
      const size = sheetSize(tile, columns, rows);
      if (size.width * size.height > SHEET_BUDGET) continue;
      const squareness = -Math.abs(Math.log(size.width / size.height));
      const score = [columns * rows, squareness];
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

/** Lays tiles out as sheets for a frame of `size`, filling each grid in reading order. */
export function paginate(
  title: string,
  size: { width: number; height: number },
  tiles: Tile[],
): Sheet[] {
  const { tile, columns, rows } = layout(size.width, size.height);
  const pages = chunk(chunk(tiles, columns), rows);
  return pages.map((page, index) => ({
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
  return sheetSize(sheet.tile, sheet.columns, sheet.rows.length).width;
}

export function sheetHtml(sheet: Sheet): string {
  const { width, height } = sheet.tile;
  const tiles = sheet.rows
    .flat()
    .map(
      (tile) =>
        `<figure><img src="data:image/png;base64,${tile.image.toString("base64")}"><figcaption>${escape(tile.label)}</figcaption></figure>`,
    );
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
html, body { margin: 0; background: #18181b; color: #f4f4f5; }
body { padding: ${PAD}px; font: 16px/${LINE}px ui-monospace, "DejaVu Sans Mono", monospace; }
h1 { margin: 0 0 ${GAP}px; height: ${TITLE}px; font-size: 18px; line-height: ${TITLE}px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.grid { display: grid; grid-template-columns: repeat(${sheet.columns}, ${width}px); gap: ${GAP}px; }
figure { margin: 0; }
img { display: block; width: ${width}px; height: ${height}px; outline: 1px solid #52525b; outline-offset: -1px; }
figcaption { box-sizing: border-box; height: ${CAPTION}px; padding-top: 4px; overflow: hidden; overflow-wrap: anywhere; }
</style></head><body><h1>${escape(sheet.title)}</h1><div class="grid">${tiles.join("")}</div></body></html>
`;
}

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
