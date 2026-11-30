import { expect, test } from "vitest";
import { execFile } from "node:child_process";
import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fixtureProject, tsc } from "./reel.ts";

const run = promisify(execFile);

test("a project type-checks against the built package, and a wrong prop is an error", async () => {
  const root = await fixtureProject("two-clips");

  await run(tsc, ["-p", root]);
  await writeFile(
    join(root, "src/wrong.tsx"),
    `import { Clip } from "reel";\nexport const wrong = <Clip frames="30">x</Clip>;\n`,
  );
  const failed = await run(tsc, ["-p", root]).catch((error: { stdout: string }) => error);

  expect("stdout" in failed ? failed.stdout : "").toContain(
    "src/wrong.tsx(2,28): error TS2322: Type 'string' is not assignable to type 'number'.",
  );
});

test("with the scaffold's tsconfig.json, imported images, footage and sound type-check as URLs", async () => {
  const root = await fixtureProject("audio-mix");
  await copyFile(
    fileURLToPath(new URL("../templates/project/tsconfig.json", import.meta.url)),
    join(root, "tsconfig.json"),
  );
  await writeFile(
    join(root, "src/still.tsx"),
    `import photo from "./photo.jpg";\nimport clip from "./clip.webm";\nimport voice from "./voice.opus";\nexport const urls: string[] = [photo, \`\${clip}#t=4\`, voice];\n`,
  );

  await run(tsc, ["-p", root]);
});
