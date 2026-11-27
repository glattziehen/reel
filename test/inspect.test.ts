import { chromium } from "playwright";
import { describe, expect, test } from "vitest";
import { startServer } from "../src/browser/server.ts";
import { locateModule } from "../src/project/config.ts";
import { fixture, reel } from "./reel.ts";

const inspectFixture = fixture("inspect");

const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const row = (
  z: number,
  module: string,
  selector: string,
  box: ReturnType<typeof rect>,
  extra: { text?: string; count?: number } = {},
) => ({ module, selector, ...extra, rect: box, opacity: 1, z });

describe("reel inspect", () => {
  // The root mounts `card` twice (in a sequence, then outside it), and each
  // card mounts `badge`. `later` follows the first card in the sequence.
  test("lists visible elements in paint order, with module mount ids, selectors and text", async () => {
    const result = await reel("inspect", inspectFixture, "--at", "0.5", "--json");

    expect(result.code).toBe(0);
    const caption =
      "A long caption that runs well past the eighty characters an inspect row keeps, …";
    expect(JSON.parse(result.stdout)).toEqual({
      t: 0.5,
      elements: [
        row(0, ".", ":host", rect(0, 0, 320, 180)),
        row(1, "card", ".card", rect(10, 10, 140, 160)),
        // <em> paints only text, so its words belong to the heading.
        row(2, "card", "h2", rect(10, 10, 140, 17), { text: "Card title" }),
        row(3, "card", ".back", rect(25, 35, 20, 20)),
        row(4, "card", ".row > i.dot", rect(20, 70, 38, 8), { count: 4 }),
        // Opacity 0, visibility hidden, display none, zero width, off canvas
        // and clipped by an overflow: hidden ancestor are all left out.
        row(8, "card", ".bar", rect(10, 166, 50, 4)),
        row(9, "badge", ":host", rect(116, 14, 30, 12), { text: "NEW" }),
        row(10, "card#2", ".card", rect(170, 10, 140, 160)),
        row(11, "card#2", "h2", rect(170, 10, 140, 17), { text: "Card title" }),
        row(12, "card#2", ".back", rect(185, 35, 20, 20)),
        row(13, "card#2", ".row > i.dot", rect(180, 70, 38, 8), { count: 4 }),
        row(17, "card#2", ".bar", rect(170, 166, 50, 4)),
        row(18, "badge#2", ":host", rect(276, 14, 30, 12), { text: "NEW" }),
        row(19, ".", ".caption", rect(10, 150, 310, 28), { text: caption }),
        // z-index 1 lifts .front out of its card, over everything after it.
        row(20, "card", ".front", rect(20, 30, 20, 20)),
        row(21, "card#2", ".front", rect(180, 30, 20, 20)),
      ],
    });
  });

  test("leaves out inactive modules and prints a compact table", async () => {
    const result = await reel("inspect", inspectFixture, "--at", "1.24");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "t=1.2s · 4 rows, back to front",
        "z  module  selector   x    y    w    h  opacity  text",
        "0  .       :host      0    0  320  180        1",
        "1  later   :host      0    0  320  180        1",
        '2  later   p          0   16  320   18        1  "later"',
        '3  .       .caption  10  150  310   28        1  "A long caption that runs well past the eighty characters an inspect row keeps, …"',
        "",
      ].join("\n"),
    );
  });

  test("a module inspected alone starts at its own time 0", async () => {
    const result = await reel("inspect", `${inspectFixture}/card`, "--at", "0", "--json");

    const dump = JSON.parse(result.stdout) as { elements: { module: string; selector: string }[] };
    expect(dump.elements.map((element) => `${element.module} ${element.selector}`)).toEqual([
      "card .card",
      "card h2",
      "card .back",
      "card .row > i.dot",
      "badge :host",
      "card .front",
    ]);
  });

  test("every selector matches exactly its element inside its module's shadow root", async () => {
    const ref = await locateModule(inspectFixture);
    const server = await startServer(ref);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
      await page.goto(server.pageUrl);
      await page.waitForFunction(() => window.__reel !== undefined);
      const checked = await page.evaluate(async () => {
        const reel = window.__reel!;
        await reel.seek(0.5);
        return reel.probe().map((element) => {
          const host = reel.host(element.module)!;
          const matches =
            element.selector === ":host"
              ? [host]
              : [...host.shadowRoot!.querySelectorAll(element.selector)];
          const box = matches[0]?.getBoundingClientRect();
          return {
            selector: `${element.module} ${element.selector}`,
            matches: matches.length,
            same: box?.x === element.rect.x && box.y === element.rect.y,
          };
        });
      });
      expect(checked.length).toBe(22);
      for (const entry of checked) expect(entry).toMatchObject({ matches: 1, same: true });
    } finally {
      await browser.close();
      await server.close();
    }
  });

  test("a time outside the module is exit 2", async () => {
    const result = await reel("inspect", inspectFixture, "--at", "2", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toContain("outside the module");
  });
});
