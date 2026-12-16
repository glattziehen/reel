Read this before sourcing a typeface or declaring a supplied font.

# Fonts

A family without an `@font-face` renders in whatever fonts the rendering machine has installed, so the same video looks different on another machine; `reel check` reports it as a `font_not_declared` note. Generic families (`sans-serif`, `serif`, `monospace`, `system-ui`) need no declaration.

For a supplied font, declare the local file with `@font-face` and follow its licence. To source a font, install Fontsource from npm. Use one of these families, all under the SIL Open Font License 1.1; use another Fontsource family only when the user names it.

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
