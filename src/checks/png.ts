import { inflateSync } from "node:zlib";
import type { Rect } from "./findings.ts";

/** Decoded pixels: `channels` bytes per pixel, rows top to bottom. */
export type Pixels = { width: number; height: number; channels: number; data: Uint8Array };

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** PNG colour type → channels, for 8-bit samples. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/**
 * Decodes an 8-bit, non-interlaced greyscale, RGB or RGBA PNG: what Chromium's
 * screenshots are. Comparing frames needs no more, so no dependency.
 */
export function decodePng(png: Buffer): Pixels {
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
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride;
    const up = out - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[out + x - channels]! : 0;
      const b = y > 0 ? data[up + x]! : 0;
      const c = x >= channels && y > 0 ? data[up + x - channels]! : 0;
      let value = line[x]!;
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) value += paeth(a, b, c);
      data[out + x] = value & 0xff;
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
 * The bounding rect of the pixels that differ between two PNGs, or
 * `undefined` when they show the same pixels. Equal bytes are equal pixels,
 * so only differing files are decoded.
 */
export function differingRect(a: Buffer, b: Buffer): Rect | undefined {
  if (a.equals(b)) return undefined;
  const one = decodePng(a);
  const two = decodePng(b);
  if (one.width !== two.width || one.height !== two.height) {
    return { x: 0, y: 0, w: Math.max(one.width, two.width), h: Math.max(one.height, two.height) };
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < one.height; y++) {
    for (let x = 0; x < one.width; x++) {
      if (samePixel(one, two, y * one.width + x)) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Compares as RGBA, so an RGB and an RGBA encoding of one frame are equal. */
function samePixel(one: Pixels, two: Pixels, index: number): boolean {
  if (one.channels === two.channels) {
    const base = index * one.channels;
    for (let i = 0; i < one.channels; i++) {
      if (one.data[base + i] !== two.data[base + i]) return false;
    }
    return true;
  }
  for (let channel = 0; channel < 4; channel++) {
    if (sample(one, index, channel) !== sample(two, index, channel)) return false;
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
