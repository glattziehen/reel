import { expect, test } from "vitest";
import { lintProject } from "../src/checks/lint/index.ts";
import { project } from "./reel.ts";

test("lints a scaffold-sized project in milliseconds", async () => {
  const dir = await project(
    Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [
        `src/scenes/scene-${i}.tsx`,
        `import { progress, useFrame } from "reel";
export function Scene${i}() {
  const p = progress(useFrame(), 0, 20);
  return <h1 style={{ opacity: p, fontFamily: "sans-serif", translate: \`0 \${40 * (1 - p)}px\` }}>Scene ${i}</h1>;
}`,
      ]),
    ),
  );

  const started = performance.now();
  expect(await lintProject(dir)).toEqual([]);
  // 200 scene files; measured at about 60 ms on the 16-core machine.
  expect(performance.now() - started).toBeLessThan(1000);
});
