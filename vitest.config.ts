import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// New files run in the development suite unless they need a full workflow
// or an idle CPU. Keep real browser and encoder coverage in the short run.
const e2e = [
  "audio",
  "audio-mix",
  "check",
  "diff",
  "export",
  "findings",
  "frames",
  "init",
  "inspect",
  "media-footage",
  "media-images",
  "media-sound",
  "media-video",
  "preview-comments",
  "preview-drafts",
  "render",
  "videos",
].map((name) => `test/${name}.test.ts`);
const playback = ["test/preview.test.ts", "test/preview-sound.test.ts"];
const bench = ["test/*-speed.test.ts"];

export default defineConfig({
  test: {
    maxWorkers: Math.max(1, Math.floor(availableParallelism() / 2)),
    globalSetup: ["test/build.ts"],
    setupFiles: ["test/setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: "fast",
          include: ["test/**/*.test.ts"],
          exclude: [...e2e, ...playback, ...bench],
        },
      },
      { extends: true, test: { name: "e2e", include: e2e } },
      // Real-time sound and playback need the machine to themselves too.
      {
        extends: true,
        test: {
          name: "playback",
          include: playback,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: "bench",
          include: bench,
          fileParallelism: false,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
