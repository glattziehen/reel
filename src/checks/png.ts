import { promisify } from "node:util";
import { constants, inflate } from "node:zlib";
import type { Rect } from "./findings.ts";

/** Decoded pixels: `channels` bytes per pixel, rows top to bottom. */
export type Pixels = { width: number; height: number; channels: number; data: Uint8Array };

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** PNG colour type → channels, for 8-bit samples. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** What decoding needs from a PNG's chunks: its size, channels and compressed pixel data. */
type Parsed = { width: number; height: number; channels: number; compressed: Buffer };

/**
 * Decodes an 8-bit, non-interlaced greyscale, RGB or RGBA PNG: what Chromium's
 * screenshots are. Comparing frames needs no more, so no dependency. zlib
 * runs on libuv's thread pool: inflating on the main thread was a quarter of
 * its time in `reel check`, and it serialised every worker's sweep behind it.
 */
export async function decodePng(png: Buffer): Promise<Pixels> {
  const parsed = parsePng(png);
  return unfilter(parsed, await inflateAll(parsed));
}

const inflateAsync = promisify(inflate);

/**
 * The filtered bytes of every row, in one output buffer: at zlib's default
 * 16 KiB, a 1080p frame took 500 round trips through the main thread, each
 * waiting behind the other workers' events.
 */
function inflateAll({ width, height, channels, compressed }: Parsed): Promise<Buffer> {
  // zlib refuses a chunk under its minimum, which a small clip's rows fall below.
  const chunkSize = Math.max(constants.Z_MIN_CHUNK, height * (width * channels + 1));
  return inflateAsync(compressed, { chunkSize });
}

function parsePng(png: Buffer): Parsed {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8]!;
      const colour = body[9]!;
      const interlace = body[12]!;
      channels = CHANNELS[colour] ?? 0;
      if (depth !== 8 || channels === 0 || interlace !== 0) {
        throw new Error(
          `unsupported PNG: depth ${depth}, colour type ${colour}, interlace ${interlace}`,
        );
      }
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  return { width, height, channels, compressed: Buffer.concat(idat) };
}

/**
 * Reverses the per-row filters. One loop per filter type: a branch per byte
 * doubled the time of a 1080p frame (Chromium filters every row with Up).
 */
function unfilter({ width, height, channels }: Parsed, raw: Buffer): Pixels {
  const stride = width * channels;
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = y * (stride + 1) + 1;
    const out = y * stride;
    const up = out - stride;
    if (filter === 0 || (filter === 2 && y === 0)) {
      data.set(raw.subarray(line, line + stride), out);
    } else if (filter === 1) {
      for (let x = 0; x < stride; x++) {
        data[out + x] = (raw[line + x]! + (x >= channels ? data[out + x - channels]! : 0)) & 0xff;
      }
    } else if (filter === 2) {
      for (let x = 0; x < stride; x++) data[out + x] = (raw[line + x]! + data[up + x]!) & 0xff;
    } else {
      for (let x = 0; x < stride; x++) {
        const a = x >= channels ? data[out + x - channels]! : 0;
        const b = y > 0 ? data[up + x]! : 0;
        const c = x >= channels && y > 0 ? data[up + x - channels]! : 0;
        const predicted = filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
        data[out + x] = (raw[line + x]! + predicted) & 0xff;
      }
    }
  }
  return { width, height, channels, data };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * The bounding rect of the pixels that differ between two PNGs and their
 * share of all pixels, or `undefined` when they show the same pixels. Equal
 * bytes are equal pixels, so only differing files are decoded.
 */
export async function differingPixels(
  a: Buffer,
  b: Buffer,
): Promise<{ rect: Rect; share: number } | undefined> {
  if (a.equals(b)) return undefined;
  const [one, two] = await Promise.all([decodePng(a), decodePng(b)]);
  if (one.width !== two.width || one.height !== two.height) {
    const rect = {
      x: 0,
      y: 0,
      w: Math.max(one.width, two.width),
      h: Math.max(one.height, two.height),
    };
    return { rect, share: 1 };
  }
  let count = 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < one.height; y++) {
    for (let x = 0; x < one.width; x++) {
      if (samePixel(one, two, y * one.width + x)) continue;
      count++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) return undefined;
  return {
    rect: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
    share: count / (one.width * one.height),
  };
}

/**
 * Which `cell` x `cell` squares hold pixels that differ, as a row-major grid
 * of `columns` x `rows` flags (cells at the right and bottom edges may be
 * partial), or `undefined` when the PNGs show the same pixels. `reel diff`
 * sorts changes by cell, where one rect would merge an expected change with
 * an unexpected one elsewhere in the frame. Both PNGs must have one size.
 * Equal rows are skipped with one native comparison each.
 */
export async function differingCells(
  a: Buffer,
  b: Buffer,
  cell: number,
): Promise<{ columns: number; rows: number; changed: Uint8Array } | undefined> {
  if (a.equals(b)) return undefined;
  const [one, two] = await Promise.all([decodePng(a), decodePng(b)]);
  if (one.width !== two.width || one.height !== two.height) {
    throw new Error(
      `frames of different sizes: ${one.width}x${one.height}, ${two.width}x${two.height}`,
    );
  }
  const { width, height } = one;
  const columns = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const changed = new Uint8Array(columns * rows);
  const sameLayout = one.channels === two.channels;
  const stride = width * one.channels;
  const left = Buffer.from(one.data.buffer, one.data.byteOffset, one.data.byteLength);
  const right = Buffer.from(two.data.buffer, two.data.byteOffset, two.data.byteLength);
  let any = false;
  for (let y = 0; y < height; y++) {
    if (
      sameLayout &&
      left.compare(right, y * stride, (y + 1) * stride, y * stride, (y + 1) * stride) === 0
    ) {
      continue;
    }
    const row = Math.floor(y / cell) * columns;
    for (let x = 0; x < width; x++) {
      const index = row + Math.floor(x / cell);
      if (changed[index] === 1 || samePixel(one, two, y * width + x)) continue;
      changed[index] = 1;
      any = true;
    }
  }
  return any ? { columns, rows, changed } : undefined;
}

/**
 * Chromium rasters large glyphs (as paths) up to 1 level apart depending on
 * what it drew before, a difference no viewer sees and the encoder discards.
 */
const PIXEL_TOLERANCE = 2;

/** Compares as RGBA, so an RGB and an RGBA encoding of one frame are equal. */
function samePixel(one: Pixels, two: Pixels, index: number): boolean {
  if (one.channels === two.channels) {
    const base = index * one.channels;
    for (let i = 0; i < one.channels; i++) {
      if (Math.abs(one.data[base + i]! - two.data[base + i]!) > PIXEL_TOLERANCE) return false;
    }
    return true;
  }
  for (let channel = 0; channel < 4; channel++) {
    if (Math.abs(sample(one, index, channel) - sample(two, index, channel)) > PIXEL_TOLERANCE) {
      return false;
    }
  }
  return true;
}

function sample(pixels: Pixels, index: number, channel: number): number {
  const base = index * pixels.channels;
  switch (pixels.channels) {
    case 1:
      return channel === 3 ? 255 : pixels.data[base]!;
    case 2:
      return channel === 3 ? pixels.data[base + 1]! : pixels.data[base]!;
    case 3:
      return channel === 3 ? 255 : pixels.data[base + channel]!;
    default:
      return pixels.data[base + channel]!;
  }
}
