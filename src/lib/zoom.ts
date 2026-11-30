/** A rectangle of a source's picture in its own pixels: left, top, width, height. */
export type Region = [x: number, y: number, w: number, h: number];

/**
 * A CSS `object-view-box` value for a `<video>` or `<img>`: the whole frame
 * at `p = 0`, `region` at `p = 1`, linear in between, so an eased `progress`
 * animates a zoom. The whole frame is `100%` of the source, so neither the
 * source's size nor the element's is needed.
 */
export function zoom(region: Region, p = 1): string {
  const [x, y, w, h] = region;
  const rest = (1 - p) * 100;
  const size = (pixels: number) =>
    rest === 0 ? `${pixels}px` : `calc(${rest}% + ${pixels * p}px)`;
  return `xywh(${x * p}px ${y * p}px ${size(w)} ${size(h)})`;
}
