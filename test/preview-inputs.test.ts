import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { planChunks, type Layout } from "../src/preview/inputs.ts";
import { fixtureProject } from "./reel.ts";

test("a long scene plays from pieces of at most a second, each with the inputs of the clips it shows", async () => {
  const root = await fixtureProject("preview-drafts");
  await mkdir(join(root, "public"));
  for (const name of ["b.wav", "c.wav"]) await writeFile(join(root, "public", name), "");
  // The fixture's clips with b stretched to 85 frames: 2.5 s before c, so three pieces of 25.
  const layout: Layout = {
    width: 320,
    height: 180,
    fps: 30,
    frames: 135,
    clips: [
      {
        id: "0",
        parentId: null,
        name: "a",
        start: 0,
        frames: 30,
        overlap: 0,
        source: "src/video.tsx:16",
      },
      {
        id: "1",
        parentId: null,
        name: "b",
        start: 30,
        frames: 85,
        overlap: 0,
        source: "src/video.tsx:19",
      },
      {
        id: "2",
        parentId: null,
        name: "c",
        start: 105,
        frames: 30,
        overlap: 10,
        source: "src/video.tsx:22",
      },
    ],
    media: [
      { src: "b.wav", clip: "1" },
      { src: "c.wav", clip: "2" },
    ],
  };
  // A shared overlay and a wrapper start on the same line as the first clip.
  const path = join(root, "src/video.tsx");
  const source = await readFile(path, "utf8");
  await writeFile(
    path,
    source
      .replace("      <Bar />", "")
      .replace("      <Montage>\n        <Clip", "\n      <Bar /><Montage><Clip"),
  );
  const chunks = await planChunks(root, "src/video.tsx", layout);
  expect(chunks.map(({ first, end, clips }) => [first, end, clips.map((one) => one.name)])).toEqual(
    [
      [0, 30, ["a"]],
      [30, 55, ["b"]],
      [55, 80, ["b"]],
      [80, 105, ["b"]],
      // c fades in over b's last 10 frames.
      [105, 135, ["b", "c"]],
    ],
  );
  const shared = ["package.json", "src/bar.tsx", "src/styles.css", "src/video.tsx"];
  expect(chunks[0]!.inputs).toEqual([...shared, "src/a.tsx", "src/shared.ts"].sort());
  for (const piece of chunks.slice(1, 4)) {
    expect(piece.inputs).toEqual([...shared, "public/b.wav", "src/b.tsx"].sort());
  }
  expect(chunks[4]!.inputs).toEqual(
    [...shared, "public/b.wav", "public/c.wav", "src/b.tsx", "src/c.tsx", "src/shared.ts"].sort(),
  );
});
