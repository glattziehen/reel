// When comments were made, as the comment list shows it: each says how long
// ago, and the newest stands out, so the one just written is easy to find.
import type { Comment } from "./comments.ts";

const MINUTE_MS = 60_000;

/** `just now`, `5 min ago`, `2 h ago`, `3 d ago`. */
export function ageLabel(created: number, now: number): string {
  const minutes = Math.floor((now - created) / MINUTE_MS);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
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
