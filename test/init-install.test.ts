import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { project, reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

type Manifest = { name: string; version: string; optionalDependencies?: Record<string, string> };

/** An npm registry on this machine, empty until `publish`. */
async function registry() {
  const dir = await tempDir();
  const published: Manifest[] = [];
  const server = createServer(async (request, response) => {
    const path = request.url!.slice(1);
    if (path.endsWith(".tgz")) return response.end(await readFile(join(dir, path)));
    const versions = published.filter((one) => one.name === path);
    if (versions.length === 0) return response.writeHead(404).end();
    // Stale at once, so npm's choice to ask again is what the test sees.
    response.setHeader("cache-control", "max-age=0");
    return response.end(
      JSON.stringify({
        name: path,
        "dist-tags": { latest: versions.at(-1)!.version },
        versions: Object.fromEntries(
          versions.map((one) => [
            one.version,
            { ...one, dist: { tarball: `${url}/${one.name}-${one.version}.tgz` } },
          ]),
        ),
      }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  onTestFinished(() => void server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    async publish(manifest: Manifest): Promise<void> {
      const { name, version } = manifest;
      await mkdir(join(dir, `${name}-${version}`, "package"), { recursive: true });
      await writeFile(
        join(dir, `${name}-${version}`, "package/package.json"),
        JSON.stringify(manifest),
      );
      await run("tar", ["-czf", `${name}-${version}.tgz`, "-C", `${name}-${version}`, "package"], {
        cwd: dir,
      });
      published.push(manifest);
    },
  };
}

// As TypeScript ships: its executable is an optional package of the same version.
test("installs an optional package released after npm cached its version list", async () => {
  const { url, publish } = await registry();
  const env = {
    ...process.env,
    npm_config_registry: url,
    npm_config_cache: await tempDir(),
  };
  const init = async (dependency: string) => {
    const dependencies = { reel: "file:./reel", [dependency]: "^1.0.0" };
    const root = await project({
      "package.json": JSON.stringify({ private: true, dependencies }),
      "reel/package.json": JSON.stringify({ name: "reel", version: "1.0.0" }),
    });
    const { code, stderr } = await reelWith({ env }, "init", root);
    expect(code, stderr).toBe(0);
    return root;
  };
  await publish({ name: "tool-exe", version: "1.0.0" });
  await init("tool-exe");
  await publish({ name: "tool-exe", version: "1.1.0" });
  await publish({
    name: "tool",
    version: "1.1.0",
    optionalDependencies: { "tool-exe": "1.1.0" },
  });

  const root = await init("tool");

  const exe = await readFile(join(root, "node_modules/tool-exe/package.json"), "utf8");
  expect(JSON.parse(exe)).toMatchObject({ version: "1.1.0" });
});
