// `data-fit`: text that takes the largest font size at which it fits its
// box, from its own size down to the minimum text size. See plan: Authoring
// model: Text that fits its box.

/** Minimum text size, as a fraction of the frame's short side: `text_too_small`'s, and the floor a fit stops at. */
export const MIN_TEXT = 0.018;

/** A fit stops once the fitting and the overflowing size are this close, in CSS pixels. */
const STEP = 0.5;

/** How far the second try moves from the estimate, looking for a size on the other side. */
const WIDEN = 1.05;

/** Line boxes may cross the padding box by this much, in CSS pixels: layout rounds to fractions of a pixel. */
const SLACK = 0.5;

/** The attribute that holds the fitted size; the runtime's one rule reads it. */
const SIZE = "data-reel-fit";

/**
 * Sizes `[data-fit]` text through a stylesheet of its own: one important
 * rule takes the size from an attribute on the element. It beats the
 * author's ordinary declarations and a paused `font-size` animation, and
 * leaves the inline `style` React owns alone, so removing the attribute
 * shows exactly what the author's styles give.
 */
export class TextFit {
  constructor(private readonly container: HTMLElement) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `[data-fit][${SIZE}] { font-size: attr(${SIZE} type(<length>)) !important; }`,
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }

  /**
   * Shows every element at its authored size. Called before React renders a
   * frame, so a component that reads a size in an effect never reads the
   * fit of the frame before.
   */
  clear(): void {
    for (const element of this.container.querySelectorAll(`[${SIZE}]`)) {
      element.removeAttribute(SIZE);
    }
  }

  /**
   * Fits every shown `[data-fit]` element, once the fonts its text uses
   * have loaded: measured in a fallback font, the size would be wrong once
   * the real one arrives. Each fit starts again from the authored size, so
   * the result depends on the frame shown, not on the frames before. A size
   * tried may select a font no size before did (a container query on the
   * text's own size); then the fonts are awaited and the fit is redone.
   */
  async run(short: number): Promise<void> {
    for (;;) {
      this.clear();
      const shown = [...this.container.querySelectorAll("[data-fit]")].filter(
        (element) => element instanceof HTMLElement && element.checkVisibility(),
      ) as HTMLElement[];
      if (shown.length === 0) return;
      // Layout is what requests a font face; `ready` waits only for requested ones.
      void this.container.offsetWidth;
      await document.fonts.ready;
      for (const element of shown) fit(element, short * MIN_TEXT);
      void this.container.offsetWidth;
      if (document.fonts.status !== "loading") return;
    }
  }
}

/**
 * Sets the largest size from the floor to the authored size at which the
 * element's text fits, to within `STEP`. Each try is a layout, so the
 * search starts at an estimate and tries once beyond it before it bisects:
 * a line's width grows in proportion to its size, and wrapped text's height
 * about with its square. Bisection assumes text that fits at one size fits
 * at every smaller one, which holds unless a size changes the layout around
 * the text (a container query, an `em` text-indent).
 */
function fit(element: HTMLElement, floor: number): void {
  const largest = parseFloat(getComputedStyle(element).fontSize);
  if (largest <= floor) return;
  const first = measure(element);
  if (first.fits) return;
  const at = (size: number) => {
    element.setAttribute(SIZE, `${size}px`);
    return measure(element).fits;
  };
  const estimate = Math.min(largest, Math.max(floor, largest * first.ratio));
  // `low` fits, `high` does not, except when nothing fits: then both are
  // the floor, and text_overflow reports the text.
  let low = floor;
  let high = largest;
  if (at(estimate)) {
    low = estimate;
    const up = Math.min(largest, estimate * WIDEN);
    if (up < largest && at(up)) low = up;
    else high = up;
  } else {
    const down = Math.max(floor, estimate / WIDEN);
    high = estimate;
    if (at(down)) low = down;
    else if (down === floor || !at(floor)) high = floor;
    else high = down;
  }
  while (high - low > STEP) {
    const mid = (low + high) / 2;
    if (at(mid)) low = mid;
    else high = mid;
  }
  element.setAttribute(SIZE, `${low}px`);
  // An important font-size of the author's, inline or in a more specific rule, wins: leave it as authored.
  if (Math.abs(parseFloat(getComputedStyle(element).fontSize) - low) > 0.01) {
    element.removeAttribute(SIZE);
  }
}

/**
 * Whether every line box of the element's text lies inside its padding box,
 * the box `text_overflow` measures against; and the ratio of box to text
 * that estimates the size that fits. A range gives each line's content area,
 * ascent to descent, which on a line height under 1 reaches past the line
 * box: it is cut to the line height, as tight leading lays text out.
 * Sideways, `text_overflow` measures content areas too, so an italic's
 * overhang counts for neither. Only HTML text counts: an image or an SVG
 * beside a label is not the label's to fit.
 */
function measure(element: HTMLElement): { fits: boolean; ratio: number } {
  const outer = element.getBoundingClientRect();
  // Transforms scale the rectangles, not clientWidth and its kin.
  const sx = element.offsetWidth > 0 ? outer.width / element.offsetWidth : 1;
  const sy = element.offsetHeight > 0 ? outer.height / element.offsetHeight : 1;
  const left = outer.left + element.clientLeft * sx;
  const top = outer.top + element.clientTop * sy;
  const right = left + element.clientWidth * sx;
  const bottom = top + element.clientHeight * sy;
  const leading = parseFloat(getComputedStyle(element).lineHeight) * sy;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const range = document.createRange();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!/\S/.test(node.nodeValue!) || node.parentElement instanceof SVGElement) continue;
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      // NaN for `line-height: normal`, whose line box holds the content area.
      const over = leading < line.height ? (line.height - leading) / 2 : 0;
      x0 = Math.min(x0, line.left);
      y0 = Math.min(y0, line.top + over);
      x1 = Math.max(x1, line.right);
      y1 = Math.max(y1, line.bottom - over);
    }
  }
  if (x0 > x1) return { fits: true, ratio: 1 };
  const fits =
    x0 >= left - SLACK && y0 >= top - SLACK && x1 <= right + SLACK && y1 <= bottom + SLACK;
  const ratio = Math.min((right - left) / (x1 - x0), Math.sqrt((bottom - top) / (y1 - y0)));
  return { fits, ratio };
}
