Read this when the video needs a typeface other than the system default (the three default families, how to download one, declare it and credit it), or when text must fit a box whatever its length.

# Fonts

A family without an `@font-face` (or a `FontFace` added with `document.fonts.add(face)` in a script) renders in whatever fonts the rendering machine has installed, so the same video looks different on another machine; `reel check` reports it as a `font_not_declared` note. Generic families (`sans-serif`, `serif`, `monospace`, `system-ui`) need no declaration. Put the font file in the project and declare it.

Use a font file the user gives you first. Otherwise use one of these families, all under the SIL Open Font License 1.1; use any other font only when the user names it and gives you its file.

| Family | Role | Weights | File | Licence |
|---|---|---|---|---|
| Inter | sans, for titles and body | 100–900 | `https://raw.githubusercontent.com/rsms/inter/v4.1/docs/font-files/InterVariable.woff2` | `https://raw.githubusercontent.com/rsms/inter/v4.1/LICENSE.txt` |
| Source Serif 4 | serif | 200–900 | `https://raw.githubusercontent.com/adobe-fonts/source-serif/4.005R/WOFF2/VAR/SourceSerif4Variable-Roman.ttf.woff2` | `https://raw.githubusercontent.com/adobe-fonts/source-serif/4.005R/LICENSE.md` |
| JetBrains Mono | monospace, for code | 100–800 | `https://raw.githubusercontent.com/JetBrains/JetBrainsMono/v2.304/fonts/variable/JetBrainsMono%5Bwght%5D.ttf` | `https://raw.githubusercontent.com/JetBrains/JetBrainsMono/v2.304/OFL.txt` |

Each file is a variable font: one file holds every weight in its range.

## 1. Download the font and its licence into `src/fonts/`

```sh
mkdir -p src/fonts
curl -fsSL -o src/fonts/InterVariable.woff2 https://raw.githubusercontent.com/rsms/inter/v4.1/docs/font-files/InterVariable.woff2
curl -fsSL -o src/fonts/Inter-LICENSE.txt https://raw.githubusercontent.com/rsms/inter/v4.1/LICENSE.txt
```

Name the files with `-o`: `SourceSerif4.woff2` and `SourceSerif4-LICENSE.md`, `JetBrainsMono.ttf` and `JetBrainsMono-OFL.txt` for the others.

## 2. Declare it in `src/styles.css`

Add an `@font-face` for each file you downloaded to the existing `src/styles.css`, keeping what is there. For Inter and JetBrains Mono:

```css
@font-face {
  font-family: "Inter";
  src: url("./fonts/InterVariable.woff2") format("woff2");
  font-weight: 100 900;
}
@font-face {
  font-family: "JetBrains Mono";
  src: url("./fonts/JetBrainsMono.ttf") format("truetype");
  font-weight: 100 800;
}
body {
  font-family: "Inter", sans-serif;
}
```

The `url()` is relative to the stylesheet; one that names no file is `missing_file`. A family declared in any stylesheet the video imports can be used in every scene. Declare only the families you use. reel waits for fonts to load before it captures a frame.

## 3. Credit

Append one row per font file to `public/CREDITS.md`. If the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`.

```
| src/fonts/InterVariable.woff2 | Inter (release v4.1) | The Inter Project Authors | SIL OFL 1.1 (src/fonts/Inter-LICENSE.txt) | https://github.com/rsms/inter |
| src/fonts/SourceSerif4.woff2 | Source Serif 4 (release 4.005R) | Adobe | SIL OFL 1.1 (src/fonts/SourceSerif4-LICENSE.md) | https://github.com/adobe-fonts/source-serif |
| src/fonts/JetBrainsMono.ttf | JetBrains Mono (release v2.304) | The JetBrains Mono Project Authors | SIL OFL 1.1 (src/fonts/JetBrainsMono-OFL.txt) | https://github.com/JetBrains/JetBrainsMono |
```

The OFL needs no credit in the video itself.

## When a download fails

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
