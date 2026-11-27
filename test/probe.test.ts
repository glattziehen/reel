import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startServer } from "../src/browser/server.ts";
import { locateModule } from "../src/project/config.ts";
import type { ProbedElement, Rect } from "../src/runtime/probe.ts";
import { frameDump } from "../src/snapshot/inspect.ts";
import { label } from "../src/snapshot/review.ts";
import { fixture } from "./reel.ts";

const browser = await chromium.launch();
afterAll(() => browser.close());

type Row = { module: string; selector: string; rect: Rect; visible: Rect; z: number };

/** Boots `dir` in a plain page, seeks to `t`, and returns the probe's rows with their raw mount ids. */
async function rowsAt(dir: string, t: number) {
  const ref = await locateModule(dir);
  const server = await startServer(ref);
  const page = await browser.newPage({
    viewport: { width: ref.config.width, height: ref.config.height },
  });
  await page.goto(server.pageUrl);
  await page.waitForFunction(() => window.__reel !== undefined);
  const elements = await page.evaluate(async (time) => {
    await window.__reel!.seek(time);
    return window.__reel!.probe();
  }, t);
  const byKey = new Map<string, ProbedElement>(
    elements.map((element) => [`${label(element.module)} ${element.selector}`, element]),
  );
  const rows: Row[] = frameDump(t, elements).dump.elements.map((row) => {
    const element = byKey.get(`${row.module} ${row.selector}`)!;
    return { ...element, z: row.z };
  });
  return { page, rows, close: () => Promise.all([page.close(), server.close()]) };
}

const fixtures = [
  ["probe", 0],
  ["inspect", 0.5],
] as const;

describe.each(fixtures)("the probe on the %s fixture", (name, t) => {
  let probed: Awaited<ReturnType<typeof rowsAt>>;
  beforeAll(async () => {
    probed = await rowsAt(fixture(name), t);
  });
  afterAll(() => probed.close());

  test("every row's selector resolves to exactly that element through the shared resolver", async () => {
    const checked = await probed.page.evaluate(
      (rows) =>
        rows.map((row) => {
          const matches = window.__reel!.resolve(row.module, row.selector);
          const box = matches[0]?.getBoundingClientRect();
          return {
            row: `${row.module} ${row.selector}`,
            matches: matches.length,
            same: box?.x === row.rect.x && box.y === row.rect.y && box.width === row.rect.w,
          };
        }),
      probed.rows,
    );
    for (const entry of checked) expect(entry).toMatchObject({ matches: 1, same: true });
  });

  test("paint order agrees with the browser's hit testing wherever two rows overlap", async () => {
    const disagreements = await probed.page.evaluate((rows) => {
      const elements = rows.map((row) => window.__reel!.resolve(row.module, row.selector)[0]!);
      const found: string[] = [];
      rows.forEach((a, i) =>
        rows.forEach((b, j) => {
          const root = elements[i]!.getRootNode() as Document | ShadowRoot;
          if (j <= i || elements[j]!.getRootNode() !== root) return;
          const x = Math.max(a.visible.x, b.visible.x);
          const y = Math.max(a.visible.y, b.visible.y);
          const right = Math.min(a.visible.x + a.visible.w, b.visible.x + b.visible.w);
          const bottom = Math.min(a.visible.y + a.visible.h, b.visible.y + b.visible.h);
          if (right - x < 2 || bottom - y < 2) return;
          const hits = root.elementsFromPoint((x + right) / 2, (y + bottom) / 2);
          const [hitA, hitB] = [hits.indexOf(elements[i]!), hits.indexOf(elements[j]!)];
          if (hitA < 0 || hitB < 0) found.push(`not hit: ${a.selector} | ${b.selector}`);
          const above = hitA < hitB;
          if (above !== a.z > b.z) found.push(`${a.selector} | ${b.selector}`);
        }),
      );
      return found;
    }, probed.rows);
    expect(disagreements).toEqual([]);
  });
});
