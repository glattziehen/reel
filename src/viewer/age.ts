// When comments were made, as the comment list shows it: each says how long
// ago, and the newest stands out, so the one just written is easy to find.
import type { Comment } from "./comments.ts";

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The unit an age is counted in: ten seconds under a minute, then minutes, hours, days. */
function unitOf(age: number): number {
  if (age < MINUTE_MS) return 10 * SECOND_MS;
  if (age < HOUR_MS) return MINUTE_MS;
  if (age < DAY_MS) return HOUR_MS;
  return DAY_MS;
}

/** `just now`, `20 s ago`, `5 min ago`, `2 h ago`, `3 d ago`. */
export function ageLabel(created: number, now: number): string {
  const age = Math.max(0, now - created);
  if (age < 10 * SECOND_MS) return "just now";
  if (age < MINUTE_MS) return `${Math.floor(age / (10 * SECOND_MS)) * 10} s ago`;
  if (age < HOUR_MS) return `${Math.floor(age / MINUTE_MS)} min ago`;
  if (age < DAY_MS) return `${Math.floor(age / HOUR_MS)} h ago`;
  return `${Math.floor(age / DAY_MS)} d ago`;
}

/**
 * How long until the age label, or whether it is recent, next changes: the
 * comment list reads the ages again then, and not before.
 */
export function untilChange(created: number, now: number): number {
  const age = Math.max(0, now - created);
  const unit = unitOf(age);
  return unit - (age % unit);
}

/** Made within the last ten minutes: part of the review still going on. */
export function isRecent(created: number, now: number): boolean {
  return now - created < 10 * MINUTE_MS;
}

/** The number of the comment made last, the higher number on a tie; none when no comment has a time. */
export function newestId(comments: readonly Comment[]): number | undefined {
  let newest: Comment | undefined;
  for (const comment of comments) {
    if (comment.created === undefined) continue;
    if (
      newest === undefined ||
      comment.created > newest.created! ||
      (comment.created === newest.created && comment.id > newest.id)
    )
      newest = comment;
  }
  return newest?.id;
}
