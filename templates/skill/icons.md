Read this before adding an icon: find it in Lucide, import it from npm, animate and credit it.

# Icons

Every icon comes from Lucide (lucide.dev, ISC licence), so the icons in a video match in style and their licence is known. Import icons from Lucide's npm packages; never paste or draw SVG paths. Lucide has no brand logos: use a logo only when the user provides the file. If Lucide has no fitting icon, go without and say so; do not take one from elsewhere.

## 1. Find it

Search Lucide's names and tags by keyword:

```sh
curl -fsS -o /tmp/lucide-tags.json https://lucide.dev/api/tags
jq -r --arg k "rocket" 'to_entries[] | select((.key + " " + (.value | join(" "))) | test("\\b" + $k + "\\b"; "i")) | .key' /tmp/lucide-tags.json
```

Each line is an icon name; `jq '.rocket' /tmp/lucide-tags.json` shows one icon's tags. Try two or three synonyms (`launch`, `rocket`, `deploy`). When the user named the icon and it exists, use it. With several good matches for an icon the user asked for, show them the names and let them pick. In code, the name is in PascalCase: `circle-check` is `CircleCheck`.

## 2. Show it

Install `lucide-react` once per project with `npm install lucide-react`, then render the icon as a component. It takes `currentColor` by default, and `size`, `color` and `strokeWidth` as props:

```tsx
// src/scenes/ready.tsx
import { Rocket } from "lucide-react";
import { appear, useFrame } from "reel";

export function Ready() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeItems: "center", background: "#0f172a" }}>
      <Rocket size={240} color="#f43f5e" style={appear(frame)} />
    </div>
  );
}
```

The stroke scales with the icon: on screen it is `strokeWidth` × size / 24 px, so the default 2 is 20 px at 240 px. To keep a given stroke, set `strokeWidth` to that many px × 24 / size.

## 3. Draw it on

To draw an icon on, its parts need `pathLength={100}`, which a `lucide-react` component cannot pass to them. Install `lucide` (`npm install lucide`): it exports each icon as a list of `[tag, attributes]` parts. Render the parts yourself:

```tsx
// src/scenes/launch.tsx
import { createElement } from "react";
import { Rocket } from "lucide";
import { ease, progress, useFrame } from "reel";

export function Launch() {
  const frame = useFrame();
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
        {/* pathLength makes every part 100 units long, so one dash offset draws them all. */}
        {Rocket.map(([tag, attributes], i) => createElement(tag, { ...attributes, key: i, pathLength: 100 }))}
      </svg>
      <p style={{ color: "white", fontSize: 64, margin: 0 }}>Launch day</p>
    </div>
  );
}
```

A round cap reaches past the end of its dash, so an undrawn part still shows a dot: keep the icon hidden until the draw starts, as above.

## 4. Credit

Append one row per icon to `public/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`:

```
| src/scenes/launch.tsx | Lucide icon "rocket" | Lucide Contributors | ISC | https://lucide.dev/icons/rocket |
```

## When Lucide is unreachable

If the tag search or the install fails, tell the user which icon is missing and carry on without it. Do not take an icon from another site or set.
