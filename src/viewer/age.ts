// How long ago a comment was made, as the comment list shows it: the
// newest stand out, so the one just written is easy to find in a long list.

/** `new` within the minute, `recent` within ten, `old` after. */
export type Recency = "new" | "recent" | "old";

export type Age = { label: string; recency: Recency };

const MINUTE_MS = 60_000;

export function ageOf(created: number, now: number): Age {
  const minutes = Math.floor((now - created) / MINUTE_MS);
  if (minutes < 1) return { label: "just now", recency: "new" };
  if (minutes < 60)
    return { label: `${minutes} min ago`, recency: minutes < 10 ? "recent" : "old" };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { label: `${hours} h ago`, recency: "old" };
  return { label: `${Math.floor(hours / 24)} d ago`, recency: "old" };
}
