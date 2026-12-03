// `data-fit`: text that takes the largest font size at which it fits its
// box, from its own size down to the minimum text size. See plan: Authoring
// model: Text that fits its box.
import { reelSheets } from "./images.ts";

/** Minimum text size, as a fraction of the frame's short side: `text_too_small`'s, and the floor a fit stops at. */
export const MIN_TEXT = 0.026;

/** A fit stops once the fitting and the overflowing size are this close, in CSS pixels. */
const STEP = 0.5;

/** How far the second try moves from the estimate, looking for a size on the other side. */
const WIDEN = 1.05;

/** Line boxes may cross the padding box by this much, in CSS pixels: layout rounds to fractions of a pixel. */
const SLACK = 0.5;

/**
 * Sizes `[data-fit]` text through a stylesheet of its own: an important
 * rule per element beats the author's ordinary declarations and a paused
 * `font-size` animation, and leaves the inline `style` React owns alone, so
 * clearing the rules shows exactly what the author's styles give.
 */
export class TextFit {
  private readonly sheet = new CSSStyleSheet();
  private readonly rules = new WeakMap<HTMLElement, CSSStyleRule>();

  constructor(private readonly container: HTMLElement) {
    reelSheets.add(this.sheet);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.sheet];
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
      const shown = [...this.container.querySelectorAll<HTMLElement>("[data-fit]")].filter(
        (element) => element.checkVisibility(),
      );
      if (shown.length === 0) return;
      for (const element of shown) this.rule(element).style.removeProperty("font-size");
      // Layout is what requests a font face; `ready` waits only for requested ones.
      void this.container.offsetWidth;
      await document.fonts.ready;
      for (const element of shown) fit(element, this.rule(element), short * MIN_TEXT);
      void this.container.offsetWidth;
      if (document.fonts.status !== "loading") return;
    }
  }

  private rule(element: HTMLElement): CSSStyleRule {
    let rule = this.rules.get(element);
    if (rule === undefined) {
      const id = String(this.sheet.cssRules.length + 1);
      element.setAttribute("data-reel-fit", id);
      const index = this.sheet.insertRule(
        `[data-fit][data-reel-fit="${id}"] {}`,
        this.sheet.cssRules.length,
      );
      rule = this.sheet.cssRules[index] as CSSStyleRule;
      this.rules.set(element, rule);
    }
    return rule;
  }
}

/**
 * Sets the largest size from the floor (or the authored size, if smaller)
 * to the authored size at which the element's text fits, to within `STEP`.
 * Each try is a layout, so the search starts at an estimate and tries once
 * beyond it before it bisects: a line's width grows in proportion to its
 * size, and wrapped text's height about with its square.
 */
function fit(element: HTMLElement, rule: CSSStyleRule, floor: number): void {
  const largest = parseFloat(getComputedStyle(element).fontSize);
  const first = measure(element);
  if (first.fits) return;
  const smallest = Math.min(floor, largest);
  const at = (size: number) => {
    rule.style.setProperty("font-size", `${size}px`, "important");
    return measure(element).fits;
  };
  const estimate = Math.min(largest, Math.max(smallest, largest * first.ratio));
  const fitsAtEstimate = at(estimate);
  // An important font-size of the author's inline style, or of a more specific rule, wins.
  if (Math.abs(parseFloat(getComputedStyle(element).fontSize) - estimate) > 0.01) {
    rule.style.removeProperty("font-size");
    return;
  }
  // `low` fits, `high` does not, except when nothing fits: then both are
  // the floor, and text_overflow reports the text.
  let low = smallest;
  let high = largest;
  if (fitsAtEstimate) {
    low = estimate;
    const up = Math.min(largest, estimate * WIDEN);
    if (up < largest && at(up)) low = up;
    else high = up;
  } else {
    const down = Math.max(smallest, estimate / WIDEN);
    high = estimate;
    if (at(down)) low = down;
    else if (down === smallest || !at(smallest)) high = smallest;
    else high = down;
  }
  while (high - low > STEP) {
    const mid = (low + high) / 2;
    if (at(mid)) low = mid;
    else high = mid;
  }
  rule.style.setProperty("font-size", `${low}px`, "important");
}

/**
 * Whether every line box of the element's text lies inside its padding box,
 * the box `text_overflow` measures against; and the ratio of box to text
 * that estimates the size that fits. Line boxes hold the ink, so text that
 * fits passes the check. Only text counts: an image beside a label is not
 * the label's to fit.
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
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const range = document.createRange();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!/\S/.test(node.nodeValue!)) continue;
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      x0 = Math.min(x0, line.left);
      y0 = Math.min(y0, line.top);
      x1 = Math.max(x1, line.right);
      y1 = Math.max(y1, line.bottom);
    }
  }
  if (x0 > x1) return { fits: true, ratio: 1 };
  const fits =
    x0 >= left - SLACK && y0 >= top - SLACK && x1 <= right + SLACK && y1 <= bottom + SLACK;
  const ratio = Math.min((right - left) / (x1 - x0), Math.sqrt((bottom - top) / (y1 - y0)));
  return { fits, ratio };
}
