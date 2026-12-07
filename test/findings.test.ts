import { describe, expect, test } from "vitest";
import { fixtureProject, reelIn, withWorkers } from "./reel.ts";

/** `reel render --json` in a copy of the fixture: exit code and findings. */
async function render(name: string, ...args: string[]) {
  const root = await fixtureProject(name);
  const run = await reelIn(root, "render", ...withWorkers(["--json", ...args]));
  return { code: run.code, findings: JSON.parse(run.stdout).findings };
}

describe("findings from the page", () => {
  test("a clean project yields none", async () => {
    expect(await render("two-clips")).toEqual({ code: 0, findings: [] });
  });

  test("timeline_invalid names the clip's JSX line and stops the render", async () => {
    expect(await render("timeline-invalid")).toEqual({
      code: 1,
      findings: [
        {
          code: "timeline_invalid",
          severity: "error",
          file: "src/video.tsx",
          line: 8,
          message: "a clip in a <Sequence> takes no start: the sequence places it",
          fix: "remove start, or move the clip out of the <Sequence>",
        },
      ],
    });
  });

  test("a Sequence takes its clips from an iterator", async () => {
    // An empty sequence would leave frame 0 one colour: first_frame_empty.
    const root = await fixtureProject("sequence-iterator");
    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(JSON.parse(run.stdout).findings).toEqual([]);
  });

  test("timeline_invalid names the line of a component that is a Sequence's child", async () => {
    expect(await render("timeline-sequence-child")).toEqual({
      code: 1,
      findings: [
        {
          code: "timeline_invalid",
          severity: "error",
          file: "src/video.tsx",
          line: 14,
          message: "every child of a <Sequence> must be a <Clip>",
          fix: "wrap the content in a <Clip frames={…}>, or move it out of the <Sequence>",
        },
      ],
    });
  });

  test("timeline_cut warns at the clip that cuts, and the render goes on", async () => {
    expect(await render("timeline-cut")).toEqual({
      code: 0,
      findings: [
        {
          code: "timeline_cut",
          severity: "warning",
          file: "src/video.tsx",
          line: 6,
          message:
            'clip "inner" runs to frame 35, but its enclosing clip ends at frame 25: its last 10 frames never show',
          fix: "lengthen its enclosing clip to 30 frames, or shorten the clip inside it",
        },
      ],
    });
  });

  test("timeline_invalid for enter on a clip outside a sequence", async () => {
    expect(await render("timeline-enter")).toEqual({
      code: 1,
      findings: [
        {
          code: "timeline_invalid",
          severity: "error",
          file: "src/video.tsx",
          line: 6,
          message:
            "enter only applies to a clip in a <Sequence>, which it enters over the clip before",
          fix: "remove enter, or put the clip in a <Sequence> after another clip",
        },
      ],
    });
  });

  test("timeline_invalid for a clip that takes its length from an empty Sequence", async () => {
    expect(await render("timeline-empty-sequence")).toEqual({
      code: 1,
      findings: [
        {
          code: "timeline_invalid",
          severity: "error",
          file: "src/video.tsx",
          line: 6,
          message:
            "a <Clip> without frames takes its length from its <Sequence>, which has no clip yet",
          fix: 'add a <Clip name="…" frames={…}> to the <Sequence>, or give the clip frames={…}',
        },
      ],
    });
  });

  test("runtime_error at the frame whose render threw, local to --scene", async () => {
    const threw = (frame: number) => ({
      code: 1,
      findings: [
        {
          code: "runtime_error",
          severity: "error",
          frames: [frame, frame],
          message: "the page threw: no frame 5",
          fix: "fix the error in the component that threw",
        },
      ],
    });
    // The clip starts at video frame 10 and throws on its own frame 5.
    expect(await render("runtime-error")).toEqual(threw(15));
    expect(await render("runtime-error", "--scene", "countdown")).toEqual(threw(5));
    expect(await render("runtime-error", "--scene", "countdown", "--range", "4-6")).toEqual(
      threw(5),
    );
  });

  test("network_request_blocked is kept when the blocked request stops a seek", async () => {
    const { code, findings } = await render("late-blocked");

    expect(code).toBe(1);
    // The image was blocked at boot: no frame of its own.
    expect(findings).toContainEqual(
      expect.objectContaining({
        code: "network_request_blocked",
        message:
          "blocked a request to https://example.com/boot.png; renders may only load files from the project",
      }),
    );
    expect(
      findings.find((one: { message: string }) => one.message.includes("boot.png")).frames,
    ).toBe(undefined);
    expect(findings).toContainEqual(
      expect.objectContaining({
        code: "network_request_blocked",
        frames: [5, 5],
        message:
          "blocked a request to https://example.com/late.json; renders may only load files from the project",
      }),
    );
  });

  test("runtime_error when the video's size depends on the window's", async () => {
    const { code, findings } = await render("window-size");

    expect(code).toBe(1);
    expect(findings).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        message:
          "the page threw: the video's size depends on the window's: 400×180 at 1920×1080, then 300×180 at 400×180; give <Reel> a fixed width and height",
      }),
    ]);
  });

  test("network_request_blocked is kept when the blocked request stops the boot", async () => {
    const { code, findings } = await render("blocked-fetch");

    expect(code).toBe(1);
    expect(findings).toContainEqual(
      expect.objectContaining({
        code: "network_request_blocked",
        message:
          "blocked a request to https://example.com/data.json; renders may only load files from the project",
      }),
    );
  });

  test("runtime_error at the file and line of each error in a module that does not compile", async () => {
    const at = (line: number, message: string) => ({
      code: "runtime_error",
      severity: "error",
      file: "src/scenes/broken.tsx",
      line,
      message: `the page could not load src/scenes/broken.tsx: ${message}`,
      fix: "fix the error at the file and line named",
    });

    expect(await render("syntax-error")).toEqual({
      code: 1,
      findings: [
        at(5, "Expected corresponding JSX closing tag for 'p'."),
        at(7, "Unexpected token. Did you mean `{'}'}` or `&rbrace;`?"),
      ],
    });
  });
});
