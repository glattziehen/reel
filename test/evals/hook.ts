// Loaded into every Node process of an eval's agent through NODE_OPTIONS:
// logs each run of reel's CLI however the agent started it (`npx reel`, a
// path into node_modules), and survives `npm install` relinking `.bin`.
import { appendFileSync, realpathSync } from "node:fs";

const log = process.env["REEL_EVAL_LOG"];
const script = process.argv[1];

function resolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

if (
  log !== undefined &&
  script !== undefined &&
  /[/\\]dist[/\\]cli[/\\]reel\.js$/.test(resolved(script))
) {
  const at = new Date().toISOString();
  const start = performance.now();
  process.on("exit", (exitCode) => {
    const seconds = Math.round(performance.now() - start) / 1000;
    const entry = { at, args: process.argv.slice(2), cwd: process.cwd(), exitCode, seconds };
    appendFileSync(log, `${JSON.stringify(entry)}\n`);
  });
}
