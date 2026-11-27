// Contact sheets: HTML grids of captured frames, each labelled, screenshotted
// in a session's browser. Limits are in the plan (Interfaces: CLI, `--review`
// sheets): vision models shrink large images, so a long video gets more
// sheets, never smaller tiles.

export type Tile = { image: Buffer; label: string; mark?: boolean };

/** A row with a heading, used by the cut strip: one row per cut. */
export type Row = { heading?: string; tiles: Tile[] };

export type Sheet = {
  title: string;
  /** Displayed tile size in CSS pixels; images are scaled to it. */
  tile: { width: number; height: number };
  columns: number;
  rows: Row[];
};

export type SheetKind = "modules" | "cuts" | "phone";

/** Tile area and grid of each sheet; the phone sheet's tiles are 360 px wide whatever the frame. */
const LAYOUT = {
  modules: { area: 800 * 450, columns: 2, rows: 2 },
  cuts: { area: 320 * 180, columns: 5, rows: 4 },
  phone: { width: 360, columns: 4, rows: 4 },
} as const;

const PAD = 16;
const GAP = 12;

/** Scale at which frames of a `width` × `height` canvas are captured for a sheet kind. */
export function captureScale(kind: "modules" | "cuts", width: number, height: number): number {
  return Math.min(1, Math.sqrt(LAYOUT[kind].area / (width * height)));
}

/** Displayed tile size for a sheet kind. */
export function tileSize(
  kind: SheetKind,
  width: number,
  height: number,
): { width: number; height: number } {
  const scale = kind === "phone" ? LAYOUT.phone.width / width : captureScale(kind, width, height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Splits tiles into sheets of at most `columns` × `rows`. The cut strip passes
 * one row per cut and each sheet takes whole rows.
 */
export function paginate(
  kind: SheetKind,
  title: string,
  size: { width: number; height: number },
  rows: Row[],
): Sheet[] {
  const { columns, rows: perSheet } = LAYOUT[kind];
  const tile = tileSize(kind, size.width, size.height);
  const pages: Row[][] = [];
  for (let i = 0; i < rows.length; i += perSheet) pages.push(rows.slice(i, i + perSheet));
  return pages.map((page, index) => ({
    title: `${title} · sheet ${index + 1} of ${pages.length}`,
    tile,
    columns,
    rows: page,
  }));
}

/** Tiles in reading order, `columns` to a row. */
export function grid(kind: SheetKind, tiles: Tile[]): Row[] {
  const { columns } = LAYOUT[kind];
  const rows: Row[] = [];
  for (let i = 0; i < tiles.length; i += columns) rows.push({ tiles: tiles.slice(i, i + columns) });
  return rows;
}

/** CSS width of the page that holds `sheet`. */
export function sheetWidth(sheet: Sheet): number {
  return 2 * PAD + sheet.columns * sheet.tile.width + (sheet.columns - 1) * GAP;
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
body { padding: ${PAD}px; font: 16px/1.3 ui-monospace, "DejaVu Sans Mono", monospace; }
h1 { margin: 0 0 ${GAP}px; font-size: 18px; }
h2 { margin: 0 0 6px; font-size: 16px; color: #fbbf24; }
section + section { margin-top: ${GAP}px; }
.grid { display: grid; grid-template-columns: repeat(${sheet.columns}, ${width}px); gap: ${GAP}px; }
figure { margin: 0; }
img { display: block; width: ${width}px; height: ${height}px; outline: 1px solid #52525b; }
.mark img { outline: 3px solid #fbbf24; }
figcaption { padding-top: 4px; overflow-wrap: anywhere; }
</style></head><body><h1>${escape(sheet.title)}</h1>${rows.join("")}</body></html>
`;
}

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
