import { describe, expect, test } from "vitest";
import { fixture, project, reel } from "./reel.ts";

const inspectFixture = fixture("inspect");

const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const row = (
  z: number,
  module: string,
  selector: string,
  box: ReturnType<typeof rect>,
  extra: { text?: string } = {},
) => ({ module, selector, ...extra, rect: box, opacity: 1, z });

/** The four `.dot`s of a card's row, 2 px apart, one row each. */
const dots = (z: number, module: string, x: number) =>
  [1, 2, 3, 4].map((n) =>
    row(z + n - 1, module, `.row > i:nth-of-type(${n})`, rect(x + (n - 1) * 10, 70, 8, 8)),
  );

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
        ...dots(4, "card", 20),
        // Opacity 0, visibility hidden, display none, zero width, off canvas
        // and clipped by an overflow: hidden ancestor are all left out.
        row(8, "card", ".bar", rect(10, 166, 50, 4)),
        row(9, "badge", ":host", rect(116, 14, 30, 12), { text: "NEW" }),
        row(10, "card#2", ".card", rect(170, 10, 140, 160)),
        row(11, "card#2", "h2", rect(170, 10, 140, 17), { text: "Card title" }),
        row(12, "card#2", ".back", rect(185, 35, 20, 20)),
        ...dots(13, "card#2", 180),
        row(17, "card#2", ".bar", rect(170, 166, 50, 4)),
        row(18, "badge#2", ":host", rect(276, 14, 30, 12), { text: "NEW" }),
        row(19, ".", ".caption", rect(10, 150, 310, 28), { text: caption }),
        // z-index 1 lifts .front out of its card, over everything after it.
        row(20, "card", ".front", rect(20, 30, 20, 20)),
        row(21, "card#2", ".front", rect(180, 30, 20, 20)),
      ],
      findings: [],
    });
  });

  test("leaves out inactive modules and prints a compact table", async () => {
    const result = await reel("inspect", inspectFixture, "--at", "1.24");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "t=1.2s · 4 elements, back to front",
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
      "card .row > i:nth-of-type(1)",
      "card .row > i:nth-of-type(2)",
      "card .row > i:nth-of-type(3)",
      "card .row > i:nth-of-type(4)",
      "badge :host",
      "card .front",
    ]);
  });

  test("text view collapses only like siblings its selector names exactly", async () => {
    const result = await reel("inspect", inspectFixture, "--at", "0.5");

    expect(result.stdout.split("\n").slice(0, 7)).toEqual([
      "t=0.5s · 22 elements, back to front",
      "    z  module   selector           x    y    w    h  opacity  text",
      "    0  .        :host              0    0  320  180        1",
      "    1  card     .card             10   10  140  160        1",
      '    2  card     h2                10   10  140   17        1  "Card title"',
      "    3  card     .back             25   35   20   20        1",
      "  4-7  card     .row > i.dot ×4   20   70   38    8        1",
    ]);
  });

  // The probe fixture also holds every stacking-context case; test/probe.test.ts checks those.
  test("clips at the padding box, shows a visible child of a hidden parent, slotted text and whole graphemes", async () => {
    const result = await reel("inspect", fixture("probe"), "--at", "0", "--json");

    const dump = JSON.parse(result.stdout) as {
      elements: { selector: string; text?: string; opacity: number }[];
    };
    const rows = new Map(dump.elements.map((element) => [element.selector, element]));
    expect(rows.has(".frame > div.peek")).toBe(false); // behind the frame's border
    expect(rows.has(".frame")).toBe(true);
    expect(rows.get(".through")?.text).toBe("shown");
    expect(rows.has(".veil")).toBe(false);
    expect(rows.get("x-slot")?.text).toBe("slotted text");
    expect(rows.get(`#${"a".repeat(600)}`)?.text).toBe(`${"x".repeat(78)}👍🏽…`);
    // A hidden sibling keeps the bars apart; one at half opacity keeps the fades apart.
    const text = (await reel("inspect", fixture("probe"), "--at", "0")).stdout.split("\n");
    expect(text.filter((line) => line.includes(".bars > i"))).toHaveLength(3);
    expect(text.filter((line) => line.includes(".fades > i"))).toHaveLength(3);
    expect(text.filter((line) => line.includes(".dots > i ×3"))).toHaveLength(1);
    // One 600-character selector widens only its own line.
    const long = text.filter((line) => line.length > 120);
    expect(long).toHaveLength(1);
    expect(long[0]).toContain("a".repeat(600));
  });

  test("findings from the page are in the JSON", async () => {
    const dir = await project({
      "scene.html": '<img src="http://example.com/a.png">',
      "scene.js": "export default { duration: 1, build() {} };",
    });

    const result = await reel("inspect", dir, "--at", "0", "--json");

    expect(result.code).toBe(1);
    const dump = JSON.parse(result.stdout) as { findings: { code: string }[] };
    expect(dump.findings.map((finding) => finding.code)).toEqual(["network_request_blocked"]);
  });

  test("a line break separates words", async () => {
    const dir = await project({
      "scene.html": '<p style="margin: 0; font-size: 20px">Your signal.<br>Tested.</p>',
      "scene.js": "export default { duration: 1, build() {} };",
    });

    const result = await reel("inspect", dir, "--at", "0", "--json");

    const dump = JSON.parse(result.stdout) as { elements: { text?: string }[] };
    expect(dump.elements.map((element) => element.text)).toContain("Your signal. Tested.");
  });

  test("a module with its own seek still has its timeline seeked", async () => {
    const dir = await project({
      "scene.html":
        '<canvas width="320" height="180" style="position: absolute"></canvas><p class="caption" style="position: absolute">Caption</p>',
      "scene.js": `export default {
        duration: 2,
        build({ root, q, tl }) {
          tl.fromTo(q(".caption"), { opacity: 0 }, { opacity: 1, duration: 0.5 }, 1);
          const context = root.querySelector("canvas").getContext("2d");
          return { seek(t) { context.fillRect(0, 0, t * 100, 10); } };
        },
      };`,
    });

    const at = async (t: string) => {
      const result = await reel("inspect", dir, "--at", t, "--json");
      const dump = JSON.parse(result.stdout) as { elements: { text?: string }[] };
      return dump.elements.map((element) => element.text).filter(Boolean);
    };

    expect(await at("0.5")).toEqual([]);
    expect(await at("1.5")).toEqual(["Caption"]);
  });

  test("a time outside the module is exit 2", async () => {
    const result = await reel("inspect", inspectFixture, "--at", "2", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toContain("outside the module");
  });
});
