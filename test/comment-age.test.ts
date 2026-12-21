import { expect, test } from "vitest";
import { ageOf } from "../src/viewer/age.ts";

test("a comment's age reads in minutes, hours, then days, and only the newest stand out", () => {
  const at = Date.UTC(2026, 0, 1);
  const minute = 60_000;
  const ages = [0, 59_999, minute, 9 * minute, 10 * minute, 60 * minute, 25 * 60 * minute].map(
    (ms) => ageOf(at, at + ms),
  );
  expect(ages).toEqual([
    { label: "just now", recency: "new" },
    { label: "just now", recency: "new" },
    { label: "1 min ago", recency: "recent" },
    { label: "9 min ago", recency: "recent" },
    { label: "10 min ago", recency: "old" },
    { label: "1 h ago", recency: "old" },
    { label: "1 d ago", recency: "old" },
  ]);
});
