Read this when the video needs a typeface other than the system default (the three default families, how to install one, use it and credit it), or when text must fit a box whatever its length.

# Fonts

A family without an `@font-face` renders in whatever fonts the rendering machine has installed, so the same video looks different on another machine; `reel check` reports it as a `font_not_declared` note. Generic families (`sans-serif`, `serif`, `monospace`, `system-ui`) need no declaration.

Install fonts from npm: Fontsource packages carry the font files, their `@font-face` rules and the licence, so never download or copy a font file yourself. Use one of these families, all under the SIL Open Font License 1.1; use another Fontsource family only when the user names it.

| Family | Role | Weights | Package | `font-family` |
|---|---|---|---|---|
| Inter | sans, for titles and body | 100–900 | `@fontsource-variable/inter` | `"Inter Variable"` |
| Source Serif 4 | serif | 200–900 | `@fontsource-variable/source-serif-4` | `"Source Serif 4 Variable"` |
| JetBrains Mono | monospace, for code | 100–800 | `@fontsource-variable/jetbrains-mono` | `"JetBrains Mono Variable"` |

Each is a variable font: one file holds every weight in its range. Fontsource names a variable family with ` Variable` at the end.

When the user gives you a font file, put it in `src/fonts/` and declare it yourself: `@font-face { font-family: "Brand"; src: url("./fonts/Brand.woff2") format("woff2"); }` in `src/styles.css`, with the `url()` relative to the stylesheet.

## 1. Install and import it

Install the package (`npm install @fontsource-variable/inter`), then import it once, in the file that uses it or in `src/video.tsx`. A family imported anywhere can be used in every scene. Import only the families you use. reel waits for fonts to load before it captures a frame.

```tsx
// src/scenes/headline.tsx
import "@fontsource-variable/inter";
import { appear, useFrame } from "reel";

export function Headline() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", background: "#0f172a", color: "white" }}>
      <h1 style={{ ...appear(frame), fontFamily: '"Inter Variable", sans-serif', fontSize: 140, fontWeight: 800, margin: 0 }}>
        Made of frames
      </h1>
    </div>
  );
}
```

For the whole video, set it once in `src/styles.css`: `body { font-family: "Inter Variable", sans-serif; }`.

## 2. Credit

Append one row per family to `public/CREDITS.md`. If the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`.

```
| @fontsource-variable/inter | Inter | The Inter Project Authors | SIL OFL 1.1 | https://github.com/rsms/inter |
| @fontsource-variable/source-serif-4 | Source Serif 4 | Adobe | SIL OFL 1.1 | https://github.com/adobe-fonts/source-serif |
| @fontsource-variable/jetbrains-mono | JetBrains Mono | The JetBrains Mono Project Authors | SIL OFL 1.1 | https://github.com/JetBrains/JetBrainsMono |
```

The OFL needs no credit in the video itself.

## When the install fails

Tell the user which font is missing and keep the generic family (`sans-serif`, `serif`, `monospace`) in its place. Do not take the font from another source.

## Text that fits its box

Text whose length you do not control (a quote, a name from data, a long translated line) spills out of a fixed box, a `text_overflow` note. Add `data-fit` to the element that holds it: reel shrinks its font size, once fonts have loaded, to the largest that fits the element's box.

```tsx
// src/scenes/quote.tsx
import { appear, useFrame } from "reel";

const quote = "Sign-ups doubled after we cut the form to three fields";

export function Quote() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", background: "#0f172a", color: "white", scale: 1 + frame * 0.0004 }}>
      {/* At 120 px the quote spills out of this 200 px box; data-fit shrinks it until it fits. */}
      <p data-fit style={{ ...appear(frame), width: 1200, height: 200, margin: 0, fontSize: 120, lineHeight: 1.15 }}>
        {quote}
      </p>
    </div>
  );
}
```

- The font size you give is the largest; text that fits keeps it. reel never goes below the minimum text size (0.018 × the frame's short side, 19.4 px at 1080, before any `scale`); text too long even there still spills (`text_overflow`), so shorten it or enlarge the box.
- The element needs a size that does not follow its text: a fixed `width` and `height`, or a flex or grid item with `min-height: 0`. A box that grows with its text never overflows, so nothing shrinks.
- Put `data-fit` on the element itself; no wrapper is needed, so grid and flex layout stay as they are. Sizes in `em` inside it shrink with it. Put it on an HTML element, not SVG text. Do not nest one `data-fit` element in another, and give it no `!important` font size, which reel cannot override. Rotated text is measured by its bounding box, so a rotated box that clips can still cut it.
- Put `data-fit` on text that does not change over the clip: the size follows the text on every frame, so typewriter text or a changing caption would shrink as it grows. Give such text a fixed size that fits its longest state.
