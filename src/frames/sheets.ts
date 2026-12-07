// Contact sheets: HTML grids of captured frames, each labelled, screenshotted
// in a session's browser. Vision models shrink large images, so every sheet
// stays within a pixel budget for any frame shape, and more frames get more
// sheets, never smaller tiles.

type Tile = {
  /** PNG or JPEG. */
  image: Buffer;
  label: string;
  mark?: boolean;
  /** Draw a grid in these pixels, the source's, over the image (`reel frames <file>`). */
  grid?: { width: number; height: number };
};

/** A row with a heading, used by the cut strip: one row per cut. */
export type Row = { heading?: string; tiles: Tile[] };

/** `frames`: a grid in reading order; `cuts`: one strip of five per cut. */
export type SheetKind = "frames" | "cuts";

export type Sheet = {
  kind: SheetKind;
  title: string;
  /** Displayed tile size in CSS pixels; images are scaled to it. */
  tile: { width: number; height: number };
  columns: number;
  /** Lines of label under each tile, and of heading over each strip. */
  text: TextLines;
  rows: Row[];
};

type TextLines = { caption: number; heading: number };

/** Largest sheet, in pixels: near what a vision model takes without shrinking much. */
export const SHEET_BUDGET = 1_800_000;

/** Tile area per kind. */
const TILE_AREA = { frames: 800 * 450, cuts: 320 * 180 } as const;
/** Frames in a cut strip: 0.2 s before, the frame before, the cut, the frame after, 0.2 s after. */
const STRIP = 5;
const MAX_GRID = 8;

// Every height on the sheet is known before it is drawn, so `sheetSize` is
// exact: labels and headings break at any character of a monospace font.
const PAD = 16;
const GAP = 12;
const LINE = 20;
const TITLE = 24;
/** Advance of one character of the sheet's 16 px monospace font, rounded up. */
const CHAR = 9.7;
/** Labels and headings get at least two lines; a long one gets as many as it needs. */
const MIN_LINES = 2;

/** Scale at which frames of a `width` × `height` canvas are captured for a sheet kind. */
export function captureScale(kind: SheetKind, width: number, height: number): number {
  return Math.min(1, Math.sqrt(TILE_AREA[kind] / (width * height)));
}

function tileSize(kind: SheetKind, width: number, height: number) {
  const scale = captureScale(kind, width, height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Lines `texts` need at most in a column `width` px wide. */
function linesFor(texts: string[], width: number): number {
  const perLine = Math.max(1, Math.floor(width / CHAR));
  return Math.max(MIN_LINES, ...texts.map((text) => Math.ceil(text.length / perLine)));
}

/**
 * Pixel size of a sheet with `columns` × `rows` tiles of `tile`, `text.caption`
 * lines of label under each (after 4 px), and on cut strips `text.heading`
 * lines of heading over each row (then 6 px).
 */
function sheetSize(
  kind: SheetKind,
  tile: { width: number; height: number },
  columns: number,
  rows: number,
  text: TextLines = { caption: MIN_LINES, heading: MIN_LINES },
): { width: number; height: number } {
  const caption = 4 + text.caption * LINE;
  const heading = kind === "cuts" ? text.heading * LINE + 6 : 0;
  return {
    width: 2 * PAD + columns * tile.width + (columns - 1) * GAP,
    height: 2 * PAD + TITLE + GAP + rows * (tile.height + caption + heading) + (rows - 1) * GAP,
  };
}

/**
 * The grid with the most tiles that fits `SHEET_BUDGET`, the squarest of
 * those; a cut strip is always one row of five per cut. At least one tile.
 */
function layout(kind: SheetKind, width: number, height: number, rows: Row[]) {
  const tile = tileSize(kind, width, height);
  const labels = rows.flatMap((row) => row.tiles.map((one) => one.label));
  const headings = rows.flatMap((row) => row.heading ?? []);
  let best = { tile, columns: kind === "cuts" ? STRIP : 1, rows: 1, score: [0, 0] };
  let bestText: TextLines = { caption: MIN_LINES, heading: MIN_LINES };
  for (let columns = 1; columns <= MAX_GRID; columns++) {
    if (kind === "cuts" && columns !== STRIP) continue;
    const text = {
      caption: linesFor(labels, tile.width),
      heading: linesFor(headings, sheetSize(kind, tile, columns, 1).width - 2 * PAD),
    };
    for (let rows = 1; rows <= MAX_GRID; rows++) {
      const size = sheetSize(kind, tile, columns, rows, text);
      if (size.width * size.height > SHEET_BUDGET) continue;
      const squareness = -Math.abs(Math.log(size.width / size.height));
      const score = [kind === "cuts" ? rows : columns * rows, squareness];
      if (
        score[0]! > best.score[0]! ||
        (score[0] === best.score[0] && score[1]! > best.score[1]!)
      ) {
        best = { tile, columns, rows, score };
        bestText = text;
      }
    }
  }
  return { tile: best.tile, columns: best.columns, rows: best.rows, text: bestText };
}

/**
 * Lays tiles out as sheets for a frame of `size`: a frames sheet fills a
 * grid in reading order; the cut strip takes `rows`, one per cut.
 */
export function paginate(
  kind: SheetKind,
  title: string,
  size: { width: number; height: number },
  rows: Row[],
): Sheet[] {
  const { tile, columns, rows: perSheet, text } = layout(kind, size.width, size.height, rows);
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
    text,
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
  return sheetSize(sheet.kind, sheet.tile, sheet.columns, sheet.rows.length, sheet.text).width;
}

/** A JPEG starts with its SOI marker, FF D8; everything else here is PNG. */
const imageType = (image: Buffer) =>
  image[0] === 0xff && image[1] === 0xd8 ? "image/jpeg" : "image/png";

export function sheetHtml(sheet: Sheet): string {
  const { width, height } = sheet.tile;
  const rows = sheet.rows.map((row) => {
    const heading = row.heading === undefined ? "" : `<h2>${escapeHtml(row.heading)}</h2>`;
    const tiles = row.tiles.map(
      (tile) =>
        `<figure${tile.mark === true ? ' class="mark"' : ""}><img src="data:${imageType(tile.image)};base64,${tile.image.toString("base64")}">${tile.grid === undefined ? "" : gridSvg(tile.grid, sheet.tile)}<figcaption>${escapeHtml(tile.label)}</figcaption></figure>`,
    );
    return `<section>${heading}<div class="grid">${tiles.join("")}</div></section>`;
  });
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
html, body { margin: 0; background: #18181b; color: #f4f4f5; }
body { padding: ${PAD}px; font: 16px/${LINE}px ui-monospace, "DejaVu Sans Mono", monospace; }
h1 { margin: 0 0 ${GAP}px; height: ${TITLE}px; font-size: 18px; line-height: ${TITLE}px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
h2 { margin: 0 0 6px; height: ${sheet.text.heading * LINE}px; font-size: 16px; color: #fbbf24; overflow: hidden; word-break: break-all; }
section + section { margin-top: ${GAP}px; }
.grid { display: grid; grid-template-columns: repeat(${sheet.columns}, ${width}px); gap: ${GAP}px; }
figure { margin: 0; position: relative; }
svg { position: absolute; left: 0; top: 0; }
img { display: block; width: ${width}px; height: ${height}px; outline: 1px solid #52525b; outline-offset: -1px; }
.mark img { outline: 3px solid #fbbf24; outline-offset: -3px; }
figcaption { box-sizing: border-box; height: ${4 + sheet.text.caption * LINE}px; padding-top: 4px; overflow: hidden; word-break: break-all; }
</style></head><body><h1>${escapeHtml(sheet.title)}</h1>${rows.join("")}</body></html>
`;
}

/** Grid steps in source pixels, smallest first. */
const GRID_STEPS = [50, 100, 200, 250, 500, 1000];
/** Closest two grid lines may be on the tile, in CSS pixels. */
const GRID_SPACING = 60;

/** Grid label chips: 12 px monospace, whose advance is 0.6 em, rounded up. */
const CHIP_CHAR = 7.3;
const CHIP_HEIGHT = 16;
const CHIP_PAD = 4;

/**
 * Lines every step of the source's pixels over a tile of `tile` size, the
 * smallest step at least `GRID_SPACING` apart, each labelled with its
 * pixel along the top and left edges.
 *
 * Each line is a magenta core on a dark casing, so one of the two contrasts
 * with any picture, and sits on a whole pixel so it stays sharp. Labels are
 * white on dark chips centred on their line. Only the top and left edges
 * carry them: every line runs unbroken to its label, and the bottom edge is
 * where captions and lower thirds sit.
 */
function gridSvg(
  source: { width: number; height: number },
  tile: { width: number; height: number },
) {
  const scale = tile.width / source.width;
  const step = GRID_STEPS.find((one) => one * scale >= GRID_SPACING) ?? GRID_STEPS.at(-1)!;
  // The sheet is captured at one device pixel per CSS pixel and every tile
  // starts on a whole pixel, so a line drawn through the centre of the tile
  // pixel its source pixel falls in keeps the 1 px stroke and 3 px casing unblurred.
  const pixelOf = (coordinate: number) => Math.floor(coordinate * scale);
  const path: string[] = [];
  const chips: string[] = [];
  const labels: string[] = [];
  const chip = (label: number, line: { x?: number; y?: number }) => {
    const width = Math.ceil(String(label).length * CHIP_CHAR) + 2 * CHIP_PAD;
    const left = line.x === undefined ? 1 : clamp(line.x - width / 2, tile.width - width - 2);
    const top =
      line.y === undefined ? 1 : clamp(line.y - CHIP_HEIGHT / 2, tile.height - CHIP_HEIGHT - 2);
    chips.push(
      `<rect x="${left + 0.5}" y="${top + 0.5}" width="${width}" height="${CHIP_HEIGHT}" rx="3"/>`,
    );
    labels.push(
      `<text x="${left + 0.5 + width / 2}" y="${top + 0.5 + CHIP_HEIGHT / 2}">${label}</text>`,
    );
  };
  for (let x = step; x < source.width; x += step) {
    const at = pixelOf(x);
    path.push(`M${at + 0.5} 0V${tile.height}`);
    chip(x, { x: at });
  }
  for (let y = step; y < source.height; y += step) {
    const at = pixelOf(y);
    path.push(`M0 ${at + 0.5}H${tile.width}`);
    chip(y, { y: at });
  }
  const d = path.join("");
  return `<svg width="${tile.width}" height="${tile.height}" viewBox="0 0 ${tile.width} ${tile.height}"><path d="${d}" fill="none" stroke="#000" stroke-opacity="0.6" stroke-width="3"/><path d="${d}" fill="none" stroke="#ff2bd6" stroke-width="1"/><g fill="#000" fill-opacity="0.8" stroke="#ff2bd6" stroke-width="1">${chips.join("")}</g><g fill="#fff" text-anchor="middle" dominant-baseline="central" style="font: 600 12px ui-monospace, 'DejaVu Sans Mono', monospace">${labels.join("")}</g></svg>`;
}

/** A chip's whole-pixel start; its border keeps 1 px clear of the tile's edges. */
function clamp(start: number, max: number): number {
  return Math.max(1, Math.min(max, Math.round(start)));
}

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
