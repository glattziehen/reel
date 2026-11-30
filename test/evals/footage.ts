// A synthesised screen recording for the footage eval: a dense dashboard in
// which a query is typed, then a results panel fills in and reacts. Each
// frame is drawn from its time and screenshotted, so the file is the same
// on every run and its text is as sharp as a real capture.
//
//   node test/evals/footage.ts <out.mp4> [--scale 2]
//
// `--scale 2` records at twice the pixels (3840×2160), as a Retina screen does.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const FPS = 30;
const SECONDS = 12;
const QUERY = "monthly revenue by region, last 12 months";
/** When typing starts and how long each key takes. */
const TYPE_AT = 1;
const KEY = 0.1;
/** When the results start to fill in, after the query is sent. */
const RESULTS_AT = TYPE_AT + QUERY.length * KEY + 0.8;

const PAGE = `<!doctype html><html><head><style>
* { box-sizing: border-box; }
body { margin: 0; width: 1920px; height: 1080px; font: 15px/1.4 system-ui, sans-serif; color: #1f2937; background: #f3f4f6; display: grid; grid-template-columns: 240px 1fr; }
nav { background: #111827; color: #d1d5db; padding: 24px 16px; }
nav b { display: block; color: #fff; font-size: 18px; margin-bottom: 24px; }
nav div { padding: 8px 12px; border-radius: 6px; margin-bottom: 4px; }
nav div.on { background: #374151; color: #fff; }
main { padding: 28px 36px; display: grid; grid-template-rows: auto auto 1fr; gap: 20px; }
h1 { margin: 0; font-size: 26px; }
.bar { display: flex; gap: 12px; align-items: center; }
.field { flex: 1; background: #fff; border: 2px solid #6366f1; border-radius: 8px; padding: 14px 16px; font-size: 20px; height: 56px; white-space: pre; }
.caret { display: inline-block; width: 2px; height: 24px; background: #111827; vertical-align: -4px; }
button { background: #6366f1; color: #fff; border: 0; border-radius: 8px; padding: 0 22px; height: 56px; font-size: 17px; }
.row { display: grid; grid-template-columns: 420px 1fr; gap: 20px; min-height: 0; }
.card { background: #fff; border-radius: 10px; padding: 18px 20px; box-shadow: 0 1px 2px #0002; }
.card h2 { margin: 0 0 12px; font-size: 16px; color: #6b7280; text-transform: uppercase; letter-spacing: .04em; }
.filters div { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px solid #e5e7eb; }
.results { position: relative; }
.empty { color: #9ca3af; font-size: 18px; padding-top: 120px; text-align: center; }
table { width: 100%; border-collapse: collapse; font-size: 16px; font-variant-numeric: tabular-nums; }
td, th { text-align: left; padding: 7px 10px; border-bottom: 1px solid #e5e7eb; }
th { color: #6b7280; font-weight: 600; }
td.n { text-align: right; }
tr.hi td { background: #eef2ff; }
.bars { display: flex; align-items: flex-end; gap: 10px; height: 180px; margin-top: 18px; }
.bars i { flex: 1; background: #6366f1; border-radius: 4px 4px 0 0; }
.bars i.hi { background: #f59e0b; }
</style></head><body>
<nav><b>Northwind BI</b><div>Overview</div><div class="on">Ask data</div><div>Dashboards</div><div>Reports</div><div>Alerts</div><div>Settings</div></nav>
<main>
<h1>Ask your data</h1>
<div class="bar"><div class="field" id="q"></div><button>Run query</button></div>
<div class="row">
<div class="card filters"><h2>Filters</h2>
<div><span>Workspace</span><span>Sales EU</span></div><div><span>Currency</span><span>EUR</span></div>
<div><span>Fiscal year</span><span>FY2026</span></div><div><span>Granularity</span><span>Month</span></div>
<div><span>Include returns</span><span>No</span></div><div><span>Source</span><span>warehouse.orders</span></div>
<div><span>Last refresh</span><span>08:14 UTC</span></div><div><span>Rows scanned</span><span id="rows">–</span></div></div>
<div class="card results"><h2>Results</h2><div id="out"></div></div>
</div></main>
<script>
const regions = [["North", 412.8, 9.1], ["South", 388.2, 4.7], ["East", 301.5, -2.3], ["West", 455.9, 12.4], ["Central", 276.4, 1.8], ["Islands", 98.3, 6.0]];
window.draw = (t, query, typeAt, key, resultsAt) => {
  const typed = Math.max(0, Math.min(query.length, Math.floor((t - typeAt) / key) + 1));
  const caretOn = t < typeAt + query.length * key + 0.05 || Math.floor(t / 0.53) % 2 === 0;
  document.getElementById("q").innerHTML = (t < typeAt ? "" : query.slice(0, typed)) + (caretOn && t < resultsAt ? '<span class="caret"></span>' : "");
  const out = document.getElementById("out");
  if (t < resultsAt) { out.innerHTML = '<div class="empty">' + (t > resultsAt - 0.7 ? "Running…" : "Results will appear here") + "</div>"; document.getElementById("rows").textContent = "–"; return; }
  const shown = Math.min(regions.length, Math.floor((t - resultsAt) / 0.12) + 1);
  const hi = t > resultsAt + 1.5 ? Math.floor((t - resultsAt - 1.5) / 0.8) % regions.length : -1;
  document.getElementById("rows").textContent = "1,284,902";
  out.innerHTML = "<table><tr><th>Region</th><th>Revenue (k€)</th><th>vs last year</th><th>Orders</th></tr>" +
    regions.slice(0, shown).map(([r, v, d], i) => '<tr class="' + (i === hi ? "hi" : "") + '"><td>' + r + '</td><td class="n">' + v.toFixed(1) + '</td><td class="n">' + (d > 0 ? "+" : "") + d.toFixed(1) + '%</td><td class="n">' + Math.round(v * 31.7).toLocaleString("en") + "</td></tr>").join("") +
    '</table><div class="bars">' + regions.slice(0, shown).map(([, v], i) => '<i class="' + (i === hi ? "hi" : "") + '" style="height:' + (v / 4.6).toFixed(0) + 'px"></i>').join("") + "</div>";
};
</script></body></html>`;

/** Writes the recording to `path`: H.264, 30 fps, 12 s, at 1920×1080 times `scale`. */
export async function recordDashboard(path: string, scale = 1): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: scale,
    });
    await page.setContent(PAGE);
    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "image2pipe",
        "-framerate",
        String(FPS),
        "-c:v",
        "png",
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        path,
      ],
      { stdio: ["pipe", "inherit", "inherit"] },
    );
    const done = new Promise<void>((resolve, reject) =>
      ffmpeg.once("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`)),
      ),
    );
    for (let frame = 0; frame < FPS * SECONDS; frame++) {
      await page.evaluate(
        ([t, query, typeAt, key, resultsAt]) => {
          (window as unknown as { draw: (...args: unknown[]) => void }).draw(
            t,
            query,
            typeAt,
            key,
            resultsAt,
          );
        },
        [frame / FPS, QUERY, TYPE_AT, KEY, RESULTS_AT] as const,
      );
      const png = await page.screenshot({ type: "png" });
      if (!ffmpeg.stdin.write(png))
        await new Promise((resume) => ffmpeg.stdin.once("drain", resume));
    }
    ffmpeg.stdin.end();
    await done;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { scale: { type: "string", default: "1" } },
  });
  if (positionals[0] === undefined)
    throw new Error("usage: node test/evals/footage.ts <out.mp4> [--scale 2]");
  await recordDashboard(positionals[0], Number(values.scale));
}
