// Shrinks a 2× capture to the output's size so that footage survives it
// unchanged and text keeps its sub-pixel positions.

/**
 * Weights over six captured pixels, centred on the two that make an output
 * pixel. Footage shown at its own size fills each such pair with copies of
 * one of its pixels (`COPY_PIXELS` in src/media/video.ts): 8 + 8 returns that pixel,
 * and 1 - 1 cancels its neighbours. The outer weights also keep a shape's
 * centre of mass where it was captured, as bilinear does, so text that moves
 * slowly does not jiggle; a plain average of each pair loses that.
 */
const WEIGHTS = "-1 1 8 8 1 -1 0";

/**
 * Halves the height. `field` keeps every second line, whose window is
 * centred on a pair; the line it drops is centred between two pairs.
 */
const HALVE_HEIGHT = `convolution=0m='${WEIGHTS}':0mode=column:0rdiv=1/16,field=bottom`;

/**
 * An FFmpeg filter from a 4:2:0 JPEG to planar 4:4:4 of half its size. Its
 * chroma planes already have that size, so only luma is filtered. The width
 * is halved as a height, on its side: in FFmpeg 9.0 the filter's row mode
 * was up to 10 levels off where column mode was exact.
 */
export const HALVE_JPEG =
  "extractplanes=y+u+v[y][u][v];" +
  `[y]${HALVE_HEIGHT},transpose=0,${HALVE_HEIGHT},transpose=0[half];` +
  "[half][u][v]mergeplanes=0x001020:yuvj444p";
