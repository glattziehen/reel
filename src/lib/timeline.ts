import type { ReactElement } from "react";

/**
 * Placement that cannot be used: thrown while rendering, reported as
 * `timeline_invalid` at `source`, the JSX line of the offending element.
 */
export class TimelineError extends Error {
  constructor(
    message: string,
    readonly fix: string,
    readonly source: string | undefined,
  ) {
    super(message);
  }
}

/**
 * Marks reel's own components: the JSX runtime passes them their JSX line
 * as `data-reel-src`, as it stamps host elements.
 */
export const SOURCE = Symbol.for("reel.source");

export function sourceOf(props: object): string | undefined {
  return (props as { "data-reel-src"?: string })["data-reel-src"];
}

/** The JSX line of each element of another component, which takes no `data-reel-src`. */
export const elementSources = new WeakMap<object, string>();

/** The JSX line of `element`, whatever its type. */
export function sourceOfElement(element: ReactElement): string | undefined {
  return sourceOf(element.props as object) ?? elementSources.get(element);
}

/** Throws unless `value` is a whole number of at least `min`. */
export function checkCount(
  value: unknown,
  what: string,
  min: number,
  source: string | undefined,
): void {
  if (typeof value === "number" && Number.isInteger(value) && value >= min) return;
  throw new TimelineError(
    `${what} must be a whole number of at least ${min}, got ${JSON.stringify(value)}`,
    `set ${what} to a whole number of frames, ${min} or more`,
    source,
  );
}

export type Elementish = ReactElement<Record<string, unknown>>;
