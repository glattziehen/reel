// How large a frame shows a `<video>`'s picture.

/**
 * Pixels of the video per pixel of the picture, a `width`×`height` source
 * shown by `element`, in the direction it is enlarged most: a halo needs only
 * one. Exact without perspective; with it, a close estimate for the nearest side
 * of the footage.
 */
export function magnification(element: HTMLElement, width: number, height: number): number {
  const style = getComputedStyle(element);
  const px = (property: string) => parseFloat(style.getPropertyValue(property)) || 0;
  const boxWidth = element.clientWidth - px("padding-left") - px("padding-right");
  const boxHeight = element.clientHeight - px("padding-top") - px("padding-bottom");
  const [viewWidth, viewHeight] = viewBox(style.getPropertyValue("object-view-box"), width, height);
  const across = boxWidth / viewWidth;
  const down = boxHeight / viewHeight;
  const contained = Math.min(across, down);
  const fitted: Record<string, number> = {
    contain: contained,
    none: 1,
    "scale-down": Math.min(1, contained),
  };
  return (fitted[style.objectFit] ?? Math.max(across, down)) * placedScale(element);
}

/** How much the transforms, perspective and `zoom` around `element` stretch it where they do so most. */
function placedScale(element: HTMLElement): number {
  let matrix = new DOMMatrix();
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    matrix = ownTransform(getComputedStyle(at)).multiply(matrix);
  }
  const [a, b, c, d] = [matrix.m11, matrix.m12, matrix.m21, matrix.m22].map(
    (value) => value * element.currentCSSZoom,
  ) as [number, number, number, number];
  // The larger singular value: the longest that any direction of length 1 becomes.
  const stretch = (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2;
  // Perspective is not in those four numbers. It shows as a box larger than
  // they predict. Squared, because a tilt enlarges its near side twice over:
  // by coming closer, and by coming closer faster along the tilt.
  const placed = element.getBoundingClientRect();
  const { offsetWidth, offsetHeight } = element;
  const perspective = Math.max(
    1,
    placed.width / (Math.abs(a) * offsetWidth + Math.abs(c) * offsetHeight),
    placed.height / (Math.abs(b) * offsetWidth + Math.abs(d) * offsetHeight),
  );
  return stretch * perspective ** 2;
}

/** An element's `rotate`, `scale` and `transform`, in the order CSS applies them. */
function ownTransform({ rotate, scale, transform }: CSSStyleDeclaration): DOMMatrix {
  const matrix = new DOMMatrix(transform);
  const [x = 1, y = x] = scale === "none" ? [] : scale.split(" ").map(Number);
  const scaled = new DOMMatrix().scale(x, y).multiply(matrix);
  if (rotate === "none") return scaled;
  // Computed as an angle, or as an axis by name or by vector and then an angle.
  const angle = rotate.split(" ").at(-1)!;
  const axis = rotate.slice(0, -angle.length).trim();
  const named: Record<string, string> = { "": "0,0,1", x: "1,0,0", y: "0,1,0" };
  const vector = named[axis] ?? axis.replaceAll(" ", ",");
  return new DOMMatrix(`rotate3d(${vector},${angle})`).multiply(scaled);
}

/** The size of the part of the picture a computed `object-view-box` shows. */
function viewBox(value: string, width: number, height: number): [number, number] {
  // Browsers compute every form of it to `inset(top right bottom left)`.
  const inset = /^inset\((.*)\)$/.exec(value);
  if (inset === null) return [width, height];
  const sides = inset[1]!.match(/calc\([^)]*\)|[^\s]+/g)!;
  const length = (side: number, whole: number) => {
    // One value stands for all four sides, two for each pair, three for a shared left and right.
    const text = sides[side] ?? sides[side - 2] ?? sides[0]!;
    let sum = 0;
    for (const [, sign, amount, unit] of text.matchAll(/([+-]?)\s*([\d.]+(?:e[+-]?\d+)?)(px|%)/g)) {
      sum += (sign === "-" ? -1 : 1) * Number(amount) * (unit === "%" ? whole / 100 : 1);
    }
    return sum;
  };
  return [
    width - length(1, width) - length(3, width),
    height - length(0, height) - length(2, height),
  ];
}
