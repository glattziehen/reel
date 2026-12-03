// `data-fit`: text that takes the largest font size at which it fits its
// box, from its own size down to the readable minimum. See plan: Authoring
// model: Text that fits its box.

/** Minimum text size, as a fraction of the frame's short side: `text_too_small`'s, and the floor a fit stops at. */
export const MIN_TEXT = 0.026;

/** A fit stops once the fitting and the overflowing size are this close, in CSS pixels. */
const STEP = 0.5;

/** How far each try moves from the estimate while it looks for a size on the other side. */
const WIDEN = 1.05;

/** The `font-size` each fitted element had in its `style` before the fit, and what the fit wrote. */
const written = new WeakMap<HTMLElement, { authored: string; fitted: string }>();

/**
 * Fits every shown `[data-fit]` element under `root`, once the fonts its
 * text uses have loaded: measured in a fallback font, the size would be
 * wrong once the real one arrives. Each fit starts again from the authored
 * size, so the result depends on the frame shown, not on the frames before.
 */
export async function fitText(root: HTMLElement, short: number): Promise<void> {
  const shown = [...root.querySelectorAll<HTMLElement>("[data-fit]")].filter((element) =>
    element.checkVisibility(),
  );
  if (shown.length === 0) return;
  for (const element of shown) restore(element);
  // Layout is what requests a font face; `ready` waits only for requested ones.
  void root.offsetWidth;
  await document.fonts.ready;
  for (const element of shown) fit(element, short * MIN_TEXT);
}

/**
 * Puts back the size the author's style gives. A `font-size` other than the
 * one the fit wrote was written since, by React or the author's code, and
 * is the new authored size.
 */
function restore(element: HTMLElement): void {
  const last = written.get(element);
  const authored =
    last !== undefined && element.style.fontSize === last.fitted
      ? last.authored
      : element.style.fontSize;
  element.style.fontSize = authored;
  written.set(element, { authored, fitted: authored });
}

/**
 * The largest size from the floor (or the authored size, if smaller) to the
 * authored size at which the element's content fits, to within `STEP`.
 * Each try is a layout, so the search starts at an estimate and widens a
 * bracket from there before it bisects: a line's width grows in proportion
 * to its size, and wrapped text's height about with its square.
 */
function fit(element: HTMLElement, floor: number): void {
  const authored = written.get(element)!.authored;
  const largest = parseFloat(getComputedStyle(element).fontSize);
  if (fits(element)) return;
  const smallest = Math.min(floor, largest);
  const ratio = Math.min(
    element.clientWidth / element.scrollWidth,
    Math.sqrt(element.clientHeight / element.scrollHeight),
  );
  const at = (size: number) => {
    element.style.fontSize = `${size}px`;
    return fits(element);
  };
  // `low` fits, `high` does not, except when nothing fits: then both are
  // the floor, and text_overflow reports the text. The estimate is usually
  // within WIDEN of the answer, which leaves a narrow bracket to bisect.
  const estimate = Math.min(largest, Math.max(smallest, largest * ratio));
  let low = smallest;
  let high = largest;
  if (at(estimate)) {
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
  element.style.fontSize = `${low}px`;
  written.set(element, { authored, fitted: element.style.fontSize });
}

/** Whether the element's content stays inside its padding box, the box `text_overflow` measures against. */
function fits(element: HTMLElement): boolean {
  return element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight;
}
