---
description: an icon: Lucide only, found by keyword and inlined as SVG
---
# Icons

Every icon comes from Lucide (lucide.dev; ISC licence). Lucide has no brand logos: use a logo only when the user provides the file, and never fetch one. If Lucide has no fitting icon, go without and say so; never draw one yourself or take one from elsewhere.

## 1. Find it

Search Lucide's names and tags by keyword:

```sh
curl -fsS -o /tmp/lucide-tags.json https://lucide.dev/api/tags
jq -r --arg k "rocket" 'to_entries[] | select((.key + " " + (.value | join(" "))) | test("\\b" + $k + "\\b"; "i")) | .key' /tmp/lucide-tags.json
```

Each line is an icon name; the search matches whole words in names and tags, and `jq '.rocket' /tmp/lucide-tags.json` shows one icon's tags. Try two or three synonyms (`launch`, `rocket`, `deploy`). When the user named the icon and it exists, use it. Otherwise, with several good matches, show the user the names and let them pick.

## 2. Fetch it

Take the SVG from the Lucide repository at the latest release:

```sh
ver=$(curl -fsS https://api.github.com/repos/lucide-icons/lucide/releases/latest | jq -r .tag_name)
curl -fsS "https://raw.githubusercontent.com/lucide-icons/lucide/$ver/icons/rocket.svg"
```

It prints:

```svg
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="24"
  height="24"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
  …
</svg>
```

Once per project, save the licence: `mkdir -p assets/licenses && curl -fsS -o assets/licenses/lucide.txt "https://raw.githubusercontent.com/lucide-icons/lucide/$ver/LICENSE"`.

## 3. Inline it in `scene.html`

Paste the markup into the module's `scene.html`. Inline is the only form that inherits `currentColor`, lets you animate single paths, and loads nothing at render; do not use `<img src="icon.svg">`, a `<use>` sprite, a CSS mask or an icon font.

```html
<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round">
  <path pathLength="100" d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
  …
</svg>
```

- Keep `viewBox`, `fill`, `stroke`, `stroke-width`, `stroke-linecap` and `stroke-linejoin`; drop `width`, `height` and `xmlns` and size it in CSS (`.icon { width: 96px; height: 96px; color: var(--color-accent); }`).
- The stroke scales with the icon: on screen it is `stroke-width` × size / 24 px, so the default 2 is 8 px at 96 px. To keep a given stroke, set `stroke-width` to that many px × 24 / size.
- To draw an icon on, give each `path` `pathLength="100"` and tween its dash: `tl.fromTo(q(".icon path"), { strokeDasharray: "100 101", strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.8, stagger: 0.1 }, 0.2)`. With `pathLength="1"` the stroke stays blank, then appears whole; a gap of 101, longer than the path, keeps a round cap from leaving a dot before the draw starts. To draw from the path's end instead, start at `strokeDasharray: "100 102", strokeDashoffset: -101`. Some icons also use `circle`, `rect` or `line`: give them `pathLength` too and include them in the selector.
- Animate the `svg` itself with `transform` and `opacity`, as any element.

## 4. Credit

Append one row per icon to `assets/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`:

```
| chapters/01-intro/scene.html | Lucide icon "rocket" | Lucide Contributors | ISC (assets/licenses/lucide.txt) | https://lucide.dev/icons/rocket |
```

## When Lucide is unreachable

If a request fails, tell the user which icon is missing and carry on without it. Never take an icon from another site or another set.
