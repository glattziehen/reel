import { expect, test } from "vitest";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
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
