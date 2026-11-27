import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// Files whose assertions time something against the wall clock (a save
// reaching the viewer, a fast batch, a scrub, lint over 200 modules, audio
// analysis): they run one at a time after the rest, with the machine to
// themselves, so their numbers measure reel and not the other test files.
const timed = [
  "test/viewer.test.ts",
  "test/watch.test.ts",
  "test/lint.test.ts",
  "test/audio.test.ts",
  "test/sample.test.ts",
];

export default defineConfig({
  test: {
    globalSetup: ["test/build.ts"],
    setupFiles: ["test/setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    projects: [
      {
        extends: true,
        test: {
          name: "parallel",
          include: ["test/**/*.test.ts"],
          exclude: timed,
          // Most files keep about four processes busy (Chromium workers,
          // FFmpeg, the CLI): more files at once only queue on the CPU.
          maxWorkers: Math.max(1, Math.floor(availableParallelism() / 4)),
        },
      },
      {
        extends: true,
        test: {
          name: "timed",
          include: timed,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
