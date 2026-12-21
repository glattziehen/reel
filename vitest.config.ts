import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// Files whose assertions time something against the wall clock (audio
// analysis, the preview's playback and updates): they run one at a time after
// the rest, with the machine to themselves, so their numbers measure reel and
// not the other test files. Only those tests belong here: every run waits for them.
const timed = ["test/audio-speed.test.ts", "test/preview.test.ts"];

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
          // A file spends much of its time waiting on Chromium, FFmpeg and the
          // CLI, so two cores per file keeps the CPU busy; a quarter left it idle.
          maxWorkers: Math.max(1, Math.floor(availableParallelism() / 2)),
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
