// Makes the render benchmark project in a new temporary directory: a copy
// of test/bench/project/ with its footage and voice, and reel linked in.
// Prints the directory. Not part of `npm test`: a render takes a minute.
//
//   node test/bench/setup.ts
import { copyFile, cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordDashboard } from "../evals/footage.ts";
import { linkModules } from "../reel.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = await mkdtemp(join(tmpdir(), "reel-bench-"));
await cp(join(here, "project"), root, { recursive: true });
await linkModules(root);
await recordDashboard(join(root, "src/demo.mp4"));
await copyFile(join(here, "../fixtures/voice/voice.mp3"), join(root, "src/voice.mp3"));
console.log(root);
