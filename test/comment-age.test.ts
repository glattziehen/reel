import { expect, test } from "vitest";
import { ageLabel, isRecent, newestId } from "../src/viewer/age.ts";
import type { Comment } from "../src/viewer/comments.ts";

const at = Date.UTC(2026, 0, 1);
const minute = 60_000;

test("a comment's age reads in minutes, hours, then days; ten minutes is still recent", () => {
  const ages = [0, 59_999, minute, 9 * minute, 10 * minute, 60 * minute, 25 * 60 * minute];
  expect(ages.map((ms) => ageLabel(at, at + ms))).toEqual([
    "just now",
    "just now",
    "1 min ago",
    "9 min ago",
    "10 min ago",
    "1 h ago",
    "1 d ago",
  ]);
  expect(ages.map((ms) => isRecent(at, at + ms))).toEqual([
    true,
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
});

test("the newest comment is the one made last, the higher number on a tie, whatever its frame", () => {
  const comment = (id: number, frame: number, created?: number): Comment => ({
    id,
    frame,
    targets: [],
    note: "",
    ...(created === undefined ? {} : { created }),
  });
  expect(newestId([comment(1, 0)])).toBeUndefined();
  expect(newestId([comment(2, 0, at + minute), comment(1, 90, at), comment(3, 5)])).toBe(2);
  expect(newestId([comment(4, 0, at), comment(5, 0, at)])).toBe(5);
});
