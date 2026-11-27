import { describe, expect, test } from "vitest";
import type { ModuleInfo } from "../src/runtime/index.ts";
import { isWithin, leafAt, mountAt } from "../src/viewer/mounts.ts";

// `card` is mounted twice: in `a` (0–2 s) and in `b` (2–4 s); `a` ends at 2 s.
const mount = (id: string, parentId: string | null, path: string, start: number, end: number) =>
  ({ id, parentId, path, start, end, duration: end - start, overlap: 0 }) satisfies ModuleInfo;
const modules = [
  mount("", null, "", 0, 4),
  mount("a", "", "a", 0, 2),
  mount("card", "a", "card", 0, 3),
  mount("b", "", "b", 2, 4),
  mount("card#2", "b", "card", 2, 4),
];

describe("the viewer's mounts", () => {
  test("a module mounted twice resolves to the copy showing at the finding's time", () => {
    expect(mountAt(modules, "card", 1)?.id).toBe("card");
    // The first copy's own window runs to 3 s, but its parent hides it from 2 s.
    expect(mountAt(modules, "card", 2.5)?.id).toBe("card#2");
    expect(mountAt(modules, "card")?.id).toBe("card");
  });

  test("a reference names the deepest module showing", () => {
    expect(leafAt(modules, 1)?.path).toBe("card");
    expect(leafAt(modules, 2.5)?.id).toBe("card#2");
  });

  test("a mount lies within its ancestors' paths", () => {
    expect(isWithin(modules, "card#2", "b")).toBe(true);
    expect(isWithin(modules, "card#2", "a")).toBe(false);
  });
});
