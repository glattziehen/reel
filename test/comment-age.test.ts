import { expect, test } from "vitest";
import { ageLabel, isRecent, newestId, untilChange } from "../src/viewer/age.ts";
import type { Comment } from "../src/viewer/comments.ts";

const at = Date.UTC(2026, 0, 1);
const second = 1000;
const minute = 60_000;

test("a comment's age reads in ten seconds, minutes, hours, then days; under ten minutes is recent", () => {
  const ages = [
    0,
    9 * second,
    10 * second,
    59 * second,
    minute,
    9 * minute,
    10 * minute,
    60 * minute,
    25 * 60 * minute,
  ];
  expect(ages.map((ms) => ageLabel(at, at + ms))).toEqual([
    "just now",
    "just now",
    "10 s ago",
    "50 s ago",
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
    true,
    true,
    false,
    false,
    false,
  ]);
});

test("the next change of an age comes at its label's next step", () => {
  const ages = [0, 9 * second, 59 * second, minute + 30 * second, 9 * minute + 59 * second];
  expect(ages.map((ms) => untilChange(at, at + ms))).toEqual([
    10 * second,
    second,
    second,
    30 * second,
    second,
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
