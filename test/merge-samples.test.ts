import { expect, test } from "vitest";
import { finding, mergeSamples, dedupeFindings } from "../src/checks/findings.ts";

const overlap = finding("text_overlap", { file: "src/video.tsx", line: 8, message: "overlap" });
const observed = (frame: number) => ({ ...overlap, frame, rect: { x: frame, y: 0, w: 4, h: 10 } });

test("worker order and duplicates do not change the span or union of overlapping boxes", () => {
  const samples = [0, 5, 10];
  const observations = [observed(5), observed(0), observed(5)];
  expect(mergeSamples(samples, observations, 10)).toEqual([
    { ...overlap, frames: [0, 5], rect: { x: 0, y: 0, w: 9, h: 10 } },
  ]);
  expect(dedupeFindings([overlap, { ...overlap }])).toEqual([overlap]);
});

test("a clean sample splits an overlap and the persistence threshold is in seconds", () => {
  expect(mergeSamples([0, 5, 10], [observed(0), observed(10)], 10)).toEqual([]);
  expect(mergeSamples([0, 5], [observed(0), observed(5)], 30)).toEqual([]);
});
