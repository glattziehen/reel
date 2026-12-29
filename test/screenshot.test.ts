import { describe, expect, test } from "vitest";
import { retryScreenshot } from "../src/browser/screenshot.ts";

const failure = "Protocol error (Page.captureScreenshot): Unable to capture screenshot";

/** A screenshot that fails `times` times with `message`, and how often it was taken. */
function failing(times: number, message = failure) {
  const shots = { taken: 0 };
  const shoot = async () => {
    if (shots.taken++ < times) throw new Error(message);
    return "image";
  };
  return { shots, shoot };
}

describe.runIf(process.platform === "darwin")("retryScreenshot", () => {
  test("takes the screenshot again when Chromium could not", async () => {
    const { shoot } = failing(2);
    expect(await retryScreenshot(shoot)).toBe("image");
  });

  test("throws Chromium's error after five attempts", async () => {
    const { shots, shoot } = failing(Infinity);
    await expect(retryScreenshot(shoot)).rejects.toThrow(failure);
    expect(shots.taken).toBe(5);
  });

  test("throws any other error at once", async () => {
    const { shots, shoot } = failing(1, "Target closed");
    await expect(retryScreenshot(shoot)).rejects.toThrow("Target closed");
    expect(shots.taken).toBe(1);
  });
});
