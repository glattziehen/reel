Read this before adding an icon: find it in Lucide, inline it as JSX, animate and credit it.

# Icons

Every icon comes from Lucide (lucide.dev, ISC licence), so the icons in a video match in style and their licence is known. Lucide has no brand logos: use a logo only when the user provides the file. If Lucide has no fitting icon, go without and say so; do not draw one yourself or take one from elsewhere.

## 1. Find it

Search Lucide's names and tags by keyword:

```sh
curl -fsS -o /tmp/lucide-tags.json https://lucide.dev/api/tags
jq -r --arg k "rocket" 'to_entries[] | select((.key + " " + (.value | join(" "))) | test("\\b" + $k + "\\b"; "i")) | .key' /tmp/lucide-tags.json
```

Each line is an icon name; `jq '.rocket' /tmp/lucide-tags.json` shows one icon's tags. Try two or three synonyms (`launch`, `rocket`, `deploy`). When the user named the icon and it exists, use it. With several good matches for an icon the user asked for, show them the names and let them pick.

## 2. Fetch it

Take the SVG from the Lucide repository at the latest release:

```sh
ver=$(curl -fsS https://api.github.com/repos/lucide-icons/lucide/releases/latest | jq -r .tag_name)
curl -fsS "https://raw.githubusercontent.com/lucide-icons/lucide/$ver/icons/rocket.svg"
```

Once per project, save the licence: `mkdir -p public/licenses && curl -fsS -o public/licenses/lucide.txt "https://raw.githubusercontent.com/lucide-icons/lucide/$ver/LICENSE"`.

## 3. Inline it as JSX

Paste the markup into the component. Inline, the icon takes `currentColor`, single paths can be animated, and nothing loads at render. Rename the hyphenated attributes for JSX (`stroke-width` → `strokeWidth`, `stroke-linecap` → `strokeLinecap`, `stroke-linejoin` → `strokeLinejoin`), keep `viewBox`, `fill` and `stroke`, and drop `xmlns`, `width` and `height` in favour of a size in `style`.

```tsx
// src/scenes/launch.tsx
import { ease, progress, useFrame } from "reel";

export function Launch() {
  const frame = useFrame();
  // pathLength="100" makes every path 100 units long, so one dash offset draws them all.
  const draw = progress(frame, 0, 30, ease.inOut);
  return (
    <div style={{ height: "100%", display: "grid", placeItems: "center", gap: 24, background: "#0f172a", color: "#f43f5e" }}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="100 1000"
        strokeDashoffset={100 * (1 - draw)}
        style={{ width: 240, height: 240, visibility: draw > 0 ? "visible" : "hidden" }}
      >
        <path pathLength={100} d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
        <path pathLength={100} d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09" />
        <path pathLength={100} d="M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z" />
        <path pathLength={100} d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05" />
      </svg>
      <p style={{ color: "white", fontSize: 64, margin: 0 }}>Launch day</p>
    </div>
  );
}
```

- The stroke scales with the icon: on screen it is `strokeWidth` × size / 24 px, so the default 2 is 20 px at 240 px. To keep a given stroke, set `strokeWidth` to that many px × 24 / size.
- To draw an icon on, give each `path`, `circle`, `rect` and `line` `pathLength={100}`, set `strokeDasharray="100 1000"` and animate `strokeDashoffset` from 100 to 0, as above. A round cap reaches past the end of its dash, so an undrawn path still shows a dot: keep the icon hidden until the draw starts.
- Move, scale or fade the `svg` like any element.

## 4. Credit

Append one row per icon to `public/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`:

```
| src/scenes/launch.tsx | Lucide icon "rocket" | Lucide Contributors | ISC (public/licenses/lucide.txt) | https://lucide.dev/icons/rocket |
```

## When Lucide is unreachable

If a request fails, tell the user which icon is missing and carry on without it. Do not take an icon from another site or set.
