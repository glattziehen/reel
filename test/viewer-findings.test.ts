import { expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { listFindings } from "../src/viewer/findings.ts";

const thrown: Finding = {
  code: "runtime_error",
  severity: "error",
  message: "the page threw: no data",
  fix: "fix the error in the component that threw",
};

test("the viewer lists a finding once however often it is seen, and skips the check's copy of it", () => {
  const overflow: Finding = { code: "out_of_canvas", severity: "error", message: "off the frame" };
  const listed = listFindings([thrown, thrown], { findings: [thrown, overflow, overflow] }, []);
  expect(listed.map((item) => [item.source, item.finding.code])).toEqual([
    ["viewer", "runtime_error"],
    ["reel check", "out_of_canvas"],
  ]);
  expect(new Set(listed.map((item) => item.key)).size).toBe(listed.length);
});
