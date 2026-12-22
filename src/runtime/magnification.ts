// How large a frame shows a `<video>`'s picture.

/**
 * Pixels of the video per pixel of the picture, a `width`×`height` source
 * shown by `element`: the geometric mean of across and down, through its box,
 * `object-fit`, `object-view-box` and every transform around it.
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
    cover: Math.max(across, down),
    none: 1,
    "scale-down": Math.min(1, contained),
  };
  let shown = fitted[style.objectFit] ?? Math.sqrt(across * down);
  shown *= element.currentCSSZoom;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    shown *= transformScale(getComputedStyle(at));
  }
  return shown;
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

/** How much an element's own `transform` and `scale` enlarge it; rotating and moving do not. */
function transformScale(style: CSSStyleDeclaration): number {
  let area = 1;
  if (style.transform !== "none") {
    const { a, b, c, d } = new DOMMatrixReadOnly(style.transform);
    area *= Math.abs(a * d - b * c);
  }
  if (style.scale !== "none") {
    const [x, y = x] = style.scale.split(" ").map(Number);
    area *= Math.abs(x! * y!);
  }
  return Math.sqrt(area);
}
