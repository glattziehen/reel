Read this when the video needs a typeface other than the system default: the three default families, how to download one, declare it and credit it.

# Fonts

A family without an `@font-face` (or a `FontFace` added with `document.fonts.add(face)` in a script) renders in whatever fonts the rendering machine has installed, so the same video looks different on another machine; `reel check` warns with `font_not_declared`. Generic families (`sans-serif`, `serif`, `monospace`, `system-ui`) need no declaration. Put the font file in the project and declare it.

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
