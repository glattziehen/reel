import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Frame, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startPreview, type Preview } from "./preview.ts";
import { fixtureProject, reelIn } from "./reel.ts";

describe("reel preview: review comments", () => {
  let root: string;
  let preview: Preview;
  let browser: Browser;
  let page: Page;
  const video = (): Frame => page.frames().find((frame) => frame !== page.mainFrame())!;
  const showsTime = (text: string) =>
    page.waitForFunction(
      (part) => document.querySelector(".time")?.textContent?.includes(part) ?? false,
      text,
    );
  const box = async (selector: string) => (await video().locator(selector).boundingBox())!;
  const ids = () =>
    page
      .locator(".comment-card")
      .evaluateAll((items) => items.map((item) => item.dataset["comment"]));
  /** The outlines of one kind over the stage, in canvas pixels. */
  const outlines = (kind: string) =>
    page.locator(`.comment-outline.${kind}`).evaluateAll((elements) =>
      elements.map((element) => {
        const style = (element as HTMLElement).style;
        return [style.left, style.top, style.width, style.height].map(parseFloat);
      }),
    );
  const agentFile = () => readFile(join(root, ".reel", "comments.md"), "utf8").catch(() => "");
  async function write(note: string): Promise<void> {
    await page.locator(".comment-input").fill(note);
    await page.locator(".comment-add").click();
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
  }

  beforeAll(async () => {
    root = await fixtureProject("preview");
    preview = await startPreview(root);
    browser = await chromium.launch();
    page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await page.goto(`${preview.url}#f=45`);
    await showsTime("Frame 45 / 79");
  });

  afterAll(async () => {
    await browser?.close();
    await preview?.stop();
  });

  test("shortcut help is modal and playback buttons match the keys", async () => {
    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog");
    expect(await dialog.innerText()).toContain("n / j");
    await page.keyboard.press("Home");
    await showsTime("Frame 45 /");
    await page.keyboard.press("Escape");
    // In a short window the help scrolls, so its last shortcut can be read.
    await page.setViewportSize({ width: 900, height: 400 });
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const last = dialog.getByText("Close or clear selection");
    await last.scrollIntoViewIfNeeded();
    const box = (await last.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(400);
    await page.setViewportSize({ width: 1280, height: 800 });
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Next frame" }).click();
    await showsTime("Frame 46 /");
    await page.keyboard.press("Home");
    await page.keyboard.press("l");
    await showsTime("Frame 60 /");
    await page.keyboard.press("h");
    await showsTime("Frame 0 /");
    // As in Vim: G to the end, gg back to the start.
    await page.keyboard.press("G");
    await showsTime("Frame 79 /");
    await page.keyboard.press("g");
    await page.keyboard.press("g");
    await showsTime("Frame 0 /");
    await page.getByRole("button", { name: "Forward two seconds" }).click();
    await showsTime("Frame 60 /");
    await page.getByRole("button", { name: "Back two seconds" }).click();
    await showsTime("Frame 0 /");
    await page.goto(`${preview.url}#f=45`);
    await page.reload();
    await showsTime("Frame 45 /");
  });

  test("t switches the viewer's theme, not the video's, and a reload keeps it", async () => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const toast = (text: string) => page.locator(".comment-toast", { hasText: text }).waitFor();
    await page.keyboard.press("?");
    expect(await page.getByRole("dialog").innerText()).toContain("Switch theme");
    await page.keyboard.press("Escape");
    expect(await theme()).toBe("light");
    await page.keyboard.press("t");
    await toast("Theme: light");
    await page.keyboard.press("t");
    await toast("Theme: dark");
    expect(await theme()).toBe("dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(
      "rgb(255, 255, 255)",
    );
    await page.reload();
    await showsTime("Frame 45 /");
    expect(await theme()).toBe("dark");
    expect(await video().evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(
      false,
    );
    // Typed into a note, t is a letter.
    await page.keyboard.press("c");
    await page.locator(".comment-input").pressSequentially("t");
    expect(await theme()).toBe("dark");
    await page.keyboard.press("Escape");
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await page.keyboard.press("t");
    await toast("Theme: system");
    expect(await theme()).toBe("light");
    await page.reload();
    await showsTime("Frame 45 /");
    expect(await theme()).toBe("light");
  });

  test("hover outlines the element; a click comments on it; the breadcrumb retargets an ancestor", async () => {
    const headline = await box(".headline");
    await page.mouse.move(headline.x + 20, headline.y + 10);
    // Under the label clip, which is a later layer: its own box takes no clicks.
    await page.waitForFunction(() => document.querySelector(".comment-outline.hover") !== null);
    expect(await outlines("hover")).toEqual([[200, 40, 344, 32]]);
    await page.mouse.click(headline.x + 20, headline.y + 10);
    const crumbs = page.locator(".comment-crumb");
    expect(await crumbs.allTextContents()).toEqual([
      "video",
      "clip problem",
      "div.scene",
      "h2.headline",
    ]);
    expect(await page.locator(".comment-crumb.current").textContent()).toBe("h2.headline");
    await write("Fit the headline inside the frame");
    // The breadcrumb's ancestor becomes the target.
    await page.mouse.click(headline.x + 20, headline.y + 10);
    await crumbs.filter({ hasText: "div.scene" }).click();
    expect(await outlines("picked")).toEqual([[0, 0, 320, 180]]);
    await write("Darker background");
    await expect.poll(ids).toEqual(["1", "2"]);
    // Outlines are the viewer's; the video's document gained nothing.
    expect(await video().evaluate(() => document.querySelectorAll("[class^=comment]").length)).toBe(
      0,
    );
  });

  test("select multiple targets with the mouse", async () => {
    await page.getByRole("button", { name: "Select multiple targets" }).click();
    for (const selector of [".headline", ".label"]) {
      const area = await box(selector);
      await page.mouse.click(area.x + 20, area.y + 10);
    }
    await page.getByRole("button", { name: "Comment on selection" }).click();
    expect(await outlines("picked")).toHaveLength(2);
    await page.getByRole("button", { name: "Close and keep draft" }).click();
  });

  test("Shift-click through an overlay, then C comments on the selection", async () => {
    await video().evaluate(() => {
      const overlay = document.createElement("img");
      overlay.alt = "";
      overlay.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
      document.querySelector("[data-reel-stage]")!.append(overlay);
    });
    const headline = await box(".headline");
    const label = await box(".label");
    await page.keyboard.down("Shift");
    await page.mouse.click(label.x + 10, label.y + 10);
    await page.mouse.click(headline.x + 20, headline.y + 10);
    await page.keyboard.up("Shift");
    expect(await outlines("picked")).toHaveLength(2);
    await page.keyboard.press("c");
    await page.locator(".comment-input:focus").waitFor();
    expect(await page.locator(".comment-input").inputValue()).toBe("");
    await write("Align these two on the left edge");
    await video()
      .locator('img[alt=""]')
      .evaluate((overlay) => overlay.remove());
  });

  test("a double click or a drag over text comments on the selection, with the quote", async () => {
    const headline = await box(".headline");
    await page.mouse.dblclick(headline.x + 30, headline.y + 16);
    expect(await page.locator(".comment-pop .comment-quote").textContent()).toBe("Rents");
    // The box reopened by the second click has the focus: typed keys are the note's, not shortcuts.
    await page.keyboard.type("Say rose, not doubled");
    await page.locator(".comment-add").click();
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    // A drag across the label's text.
    const label = await box(".label");
    await page.mouse.move(label.x + 1, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(label.x + label.width - 1, label.y + label.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await page.locator(".comment-pop .comment-quote").textContent()).toBe("Up 12%");
    await page.keyboard.press("Escape");
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
  });

  test("comment on frame names the whole frame; .reel/comments.md has every comment", async () => {
    await page.locator(".frame-comment").click();
    expect(await page.locator(".comment-crumb").allTextContents()).toEqual(["video"]);
    await write("Too much empty space on the right");
    await page.locator(".comments-tab").click();
    // The viewer shows a comment once the server has stored it.
    await expect.poll(() => page.locator(".comments-tab").textContent()).toBe("Comments 5");
    // Each says when it was made, so the newest is easy to find.
    expect(await page.locator('.comment-card[data-comment="5"] .comment-age').textContent()).toBe(
      "just now",
    );
    // Only the newest stands out, though all five were made within the minute.
    expect(
      await page
        .locator(".comment-age.newest")
        .evaluateAll((ages) =>
          ages.map((age) => age.closest<HTMLElement>(".comment-card")!.dataset["comment"]),
        ),
    ).toEqual(["5"]);
    // One numbered mark per target at this frame.
    expect(await page.locator(".comment-mark").count()).toBe(6);
    await expect.poll(agentFile).toBe(MARKDOWN);
    // `reel comments` prints the same.
    const printed = await reelIn(root, "comments");
    expect(printed.code).toBe(0);
    expect(printed.stdout).toBe(MARKDOWN);
  });

  test("Copy all copies the comments as a prompt", async () => {
    await page.locator(".comments-copy").click();
    await page.locator(".comment-toast", { hasText: "Copied 5 comments" }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT);
  });

  test("yy copies all comments too", async () => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await page.keyboard.press("y");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("");
    await page.keyboard.press("y");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT);
  });

  test("a comment's Copy copies only that comment as a prompt", async () => {
    await page.locator('.comment-card[data-comment="1"] .comment-copy').click();
    await page.locator(".comment-toast", { hasText: "Copied the comment" }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      PROMPT.slice(0, PROMPT.indexOf("---\n") + 4),
    );
  });

  test("comments persist across a reload; delete keeps the numbers and undo restores", async () => {
    await page.reload();
    await showsTime("Frame 45 / 79");
    await page.locator(".comments-tab").click();
    await expect.poll(ids).toEqual(["1", "2", "3", "4", "5"]);
    const remove = page.locator('.comment-card[data-comment="2"] .comment-delete');
    await remove.click();
    expect(await remove.textContent()).toBe("Delete?");
    await remove.click();
    await expect.poll(ids).toEqual(["1", "3", "4", "5"]);
    await page.locator(".comment-undo").click();
    await expect.poll(ids).toEqual(["1", "2", "3", "4", "5"]);
    // The note edits in place, and the file follows.
    await page
      .locator('.comment-card[data-comment="5"] textarea')
      .pressSequentially("Less empty space on the right", { delay: 5 });
    // Typed after the old note: the comment's text is the two run together.
    const edited = "Too much empty space on the rightLess empty space on the right";
    await expect.poll(agentFile).toContain(edited);
    await page.getByRole("button", { name: "Copy comment 5" }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(`(frame 45, frame 5 of clip label)\nthe whole frame\n\n${edited}\n\n---\n`);
    await page.reload();
    await showsTime("Frame 45 / 79");
    await page.locator(".comments-tab").click();
    expect(await page.locator('.comment-card[data-comment="5"] textarea').inputValue()).toBe(
      edited,
    );
  });

  test("note edits keep focus and sync across tabs", async () => {
    const note = page.locator('.comment-card[data-comment="4"] textarea');
    await note.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" now");
    await expect.poll(agentFile).toContain("Say rose, not doubled now");
    expect(await note.evaluate((element) => element === document.activeElement)).toBe(true);
    await page.keyboard.type("!");
    expect(await note.inputValue()).toBe("Say rose, not doubled now!");

    // Another tab edits a note this one has focused, untouched: leaving it shows the edit.
    const other = page.locator('.comment-card[data-comment="2"] textarea');
    await other.click();
    const reply = await fetch(`${preview.origin}/__reel/comments`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: preview.origin },
      body: JSON.stringify({
        change: { op: "note", id: 2, note: "Edited in another tab" },
        name: "video",
        video: { width: 320, height: 180, fps: 30 },
        project: await realpath(root),
      }),
    });
    expect(reply.status).toBe(200);
    await page.waitForTimeout(200);
    expect(await other.inputValue()).toBe("Darker background");
    await page.locator(".comments-actions").click({ position: { x: 5, y: 5 } });
    await expect.poll(() => other.inputValue()).toBe("Edited in another tab");
  });

  test("a comment jumps to its frame; a click while playing only pauses", async () => {
    await page.keyboard.press("Home");
    await showsTime("Frame 0 /");
    expect(await page.locator(".comment-mark").count()).toBe(0);
    await page.locator('.comment-card[data-comment="1"] .comment-jump').click();
    await showsTime("Frame 45 /");
    await page.waitForFunction(() => document.querySelectorAll(".comment-mark").length === 6);
    await page.keyboard.press("Home");
    await page.locator(".play").click();
    await page.waitForFunction(() => document.querySelector(".play")?.textContent === "Pause");
    const stage = (await page.locator(".stage-frame").boundingBox())!;
    await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await page.waitForFunction(() => document.querySelector(".play")?.textContent === "Play");
    expect(await page.locator(".comment-pop").isHidden()).toBe(true);
    // Space, pressed with the video's document focused, still plays.
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector(".play")?.textContent === "Pause");
    await page.keyboard.press("Space");
  });

  test("Esc keeps a draft for its element; Cancel drops it", async () => {
    await page.locator('.comment-card[data-comment="1"] .comment-jump').click();
    await showsTime("Frame 45 /");
    // Away from the numbered marks at its top left corner.
    const headline = (await video().locator(".headline").boundingBox())!;
    await page.mouse.click(headline.x + 60, headline.y + headline.height * 0.75);
    await page.locator(".comment-input").fill("Half a thought");
    await page.keyboard.press("Escape");
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await page.mouse.click(headline.x + 60, headline.y + headline.height * 0.75);
    expect(await page.locator(".comment-input").inputValue()).toBe("Half a thought");
    await page.locator(".comment-pop button", { hasText: "Cancel" }).click();
    await page.mouse.click(headline.x + 60, headline.y + headline.height * 0.75);
    expect(await page.locator(".comment-input").inputValue()).toBe("");
    await page.keyboard.press("Escape");
  });

  test("two tabs of one project keep each other's comments and numbers", async () => {
    // Another browser context: they share nothing but the server.
    const other = await browser.newPage();
    try {
      await other.goto(`${preview.url}#f=45`);
      await other.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("Frame 45 / 79"),
      );
      const frame = other.frames().find((one) => one !== other.mainFrame())!;
      const label = (await frame.locator(".label").boundingBox())!;
      await other.mouse.click(label.x + 10, label.y + 10);
      await other.locator(".comment-input").fill("From the second tab");
      await other.locator(".comment-add").click();
      // The first tab sees it, and its next comment takes the next number.
      await page.waitForFunction(
        () => document.querySelector('.comment-card[data-comment="6"]') !== null,
      );
      await page.locator(".frame-comment").click();
      await page.locator(".comment-input").fill("From the first tab");
      await page.locator(".comment-add").click();
      await other.waitForFunction(
        () => document.querySelector(".comments-tab")?.textContent === "Comments 7",
      );
      // In frame order: the first tab's note is on an earlier frame.
      await expect
        .poll(async () => (await ids()).sort())
        .toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    } finally {
      await other.close();
    }
  });

  test("a number is never given twice, so an old one cannot name a new note", async () => {
    await page.locator('.comment-card[data-comment="7"] .comment-delete').click();
    await page.locator('.comment-card[data-comment="7"] .comment-delete').click();
    await expect.poll(ids).not.toContain("7");
    await page.locator(".frame-comment").click();
    await write("After a delete");
    await expect.poll(ids).toContain("8");
  });

  /**
   * Whether the focused element shows in the comment list: its whole card when
   * the card fits, note included; else the element itself, or, taller than
   * the list, part of it.
   */
  const focusShows = () =>
    page.evaluate(() => {
      const list = document.querySelector(".comment-list")!.getBoundingClientRect();
      const focused = document.activeElement!;
      const card = focused.closest(".comment-card")!.getBoundingClientRect();
      const own = focused.getBoundingClientRect();
      // Within a pixel: the list's edge falls between device pixels.
      const inside = (box: DOMRect) => box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
      if (card.height <= list.height) return inside(card);
      if (own.height <= list.height) return inside(own);
      return own.top < list.bottom && own.bottom > list.top;
    });

  test("N and P follow frame order, including ties, and wrap without editing notes", async () => {
    await page.keyboard.press("Home");
    await showsTime("Frame 0 /");
    await page.keyboard.press("c");
    // Taller than the list: reached from below, the top of its card, where focus goes, still shows.
    await write(["np", ...Array.from({ length: 44 }, (_, i) => `line ${i + 1}`)].join("\n"));
    await page.getByRole("button", { name: /^Findings/ }).click();
    for (const [key, id] of [
      ["n", 9],
      ["n", 1],
      ["j", 2],
      ["k", 1],
      ["p", 9],
      ["p", 8],
    ] as const) {
      await page.keyboard.press(key);
      expect(await page.locator(".comment-card:focus-within").getAttribute("data-comment")).toBe(
        String(id),
      );
      await showsTime(id === 9 ? "Frame 0 /" : "Frame 45 /");
      expect(await focusShows(), `comment ${id}`).toBe(true);
    }
    // A click on a mark focuses its note, in view even in a tall card.
    await page.keyboard.press("Home");
    await page.locator('.comment-mark[data-comment="9"]').click();
    expect(
      await page.evaluate(() =>
        document.activeElement?.closest(".comment-card")?.getAttribute("data-comment"),
      ),
    ).toBe("9");
    expect(await focusShows()).toBe(true);
    await page.getByRole("button", { name: "Next comment" }).click();
    await showsTime("Frame 45 /");
    await page.getByRole("button", { name: "Next comment" }).click();
    expect(await page.locator(".comment-card:focus-within").getAttribute("data-comment")).toBe("2");
    await page.locator('.comment-card:focus-within [title="Frame 45"]').waitFor();
    await page.locator('[data-comment="9"] .comment-delete').dblclick();
    await expect.poll(ids).not.toContain("9");
  });

  test("an open tab follows a restarted preview, and a comment that fails to save keeps its text", async () => {
    const port = new URL(preview.origin).port;
    await preview.stop();
    await page.locator(".status").waitFor();
    await page.locator(".frame-comment").click();
    await page.locator(".comment-input").fill("Saved once the preview is back");
    await page.locator(".comment-add").click();
    await page.locator(".comment-toast", { hasText: "Comments not saved" }).waitFor();
    expect(await page.locator(".comment-input").inputValue()).toBe(
      "Saved once the preview is back",
    );

    preview = await startPreview(root, "--port", port);
    await page.locator(".status").waitFor({ state: "detached" });
    // The video's page reloads once the server is back; booted, it closes the box and keeps its text as a draft.
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await page.locator(".frame-comment").click();
    expect(await page.locator(".comment-input").inputValue()).toBe(
      "Saved once the preview is back",
    );
    await page.locator(".comment-add").click();
    await page.locator(".comment-pop").waitFor({ state: "hidden" });
    await expect.poll(ids).toContain("10");
  });
});

/** `.reel/comments.md` with the five comments the review tests write, for `test/fixtures/preview` at f45. */
const MARKDOWN = `Review from reel preview: 5 comments. f45 is frame 45 of the video (30 fps, from 0); "label f5" is frame 5 counted from the start of the named clip label. Boxes are x,y width×height in video pixels (320×180, origin top left). Each target is the JSX line that drew it.

## 1 · f45 · label f5

- \`src/scenes/problem.tsx:9\` h2 "Rents doubled since 2015" at 200,40 344×32

Fit the headline inside the frame

## 2 · f45 · label f5

- \`src/scenes/problem.tsx:8\` div "Rents doubled since 2015 / 25" at 0,0 320×180

Darker background

## 3 · f45 · label f5

- \`src/video.tsx:17\` p "Up 12%" at 20,100 79×27
- \`src/scenes/problem.tsx:9\` h2 "Rents doubled since 2015" at 200,40 344×32

Align these two on the left edge

## 4 · f45 · label f5

- \`src/scenes/problem.tsx:9\` h2 "Rents doubled since 2015" at 200,40 344×32

> Rents

Say rose, not doubled

## 5 · f45 · label f5

- the whole frame

Too much empty space on the right
`;

const PROMPT = `(frame 45, frame 5 of clip label)
src/scenes/problem.tsx:9 h2 "Rents doubled since 2015"

Fit the headline inside the frame

---

(frame 45, frame 5 of clip label)
src/scenes/problem.tsx:8 div "Rents doubled since 2015 / 25"

Darker background

---

(frame 45, frame 5 of clip label)
src/video.tsx:17 p "Up 12%"
src/scenes/problem.tsx:9 h2 "Rents doubled since 2015"

Align these two on the left edge

---

(frame 45, frame 5 of clip label)
src/scenes/problem.tsx:9 h2 "Rents doubled since 2015"

> Rents

Say rose, not doubled

---

(frame 45, frame 5 of clip label)
the whole frame

Too much empty space on the right

---
`;
