---
description: a typeface: the default set (Inter, Source Serif 4, JetBrains Mono), downloaded into shared/fonts/
---
# Fonts

Use these families, all under the SIL Open Font License 1.1. A font the user provides comes first; any other font only when the user names it and gives you its file.

| Family | Role | Weights | File (stable release URL) | Licence file |
|---|---|---|---|---|
| Inter | sans, the default for titles and body | 100–900 | `https://raw.githubusercontent.com/rsms/inter/v4.1/docs/font-files/InterVariable.woff2` | `https://raw.githubusercontent.com/rsms/inter/v4.1/LICENSE.txt` |
| Source Serif 4 | serif | 200–900 | `https://raw.githubusercontent.com/adobe-fonts/source-serif/4.005R/WOFF2/VAR/SourceSerif4Variable-Roman.ttf.woff2` | `https://raw.githubusercontent.com/adobe-fonts/source-serif/4.005R/LICENSE.md` |
| JetBrains Mono | monospace, for code | 100–800 | `https://raw.githubusercontent.com/JetBrains/JetBrainsMono/v2.304/fonts/variable/JetBrainsMono%5Bwght%5D.ttf` | `https://raw.githubusercontent.com/JetBrains/JetBrainsMono/v2.304/OFL.txt` |

Each file is a variable font: one file holds every weight in the range.

## 1. Download the font and its licence

Renders block the network, so the file goes into the project; never link a font CDN stylesheet. Keep each licence next to its font:

```sh
mkdir -p shared/fonts
curl -fsSL -o shared/fonts/InterVariable.woff2 https://raw.githubusercontent.com/rsms/inter/v4.1/docs/font-files/InterVariable.woff2
curl -fsSL -o shared/fonts/Inter-LICENSE.txt https://raw.githubusercontent.com/rsms/inter/v4.1/LICENSE.txt
```

Name the files with `-o` (the JetBrains Mono URL ends in an encoded `[wght]`): `InterVariable.woff2` and `Inter-LICENSE.txt`, `SourceSerif4.woff2` and `SourceSerif4-LICENSE.md`, `JetBrainsMono.ttf` and `JetBrainsMono-OFL.txt`.

## 2. Declare it in `shared/tokens.css`

```css
@font-face {
  font-family: "Inter";
  src: url("fonts/InterVariable.woff2") format("woff2");
  font-weight: 100 900;
  font-style: normal;
}
@font-face {
  font-family: "Source Serif 4";
  src: url("fonts/SourceSerif4.woff2") format("woff2");
  font-weight: 200 900;
  font-style: normal;
}
@font-face {
  font-family: "JetBrains Mono";
  src: url("fonts/JetBrainsMono.ttf") format("truetype");
  font-weight: 100 800;
  font-style: normal;
}
:root {
  --font-display: "Inter", sans-serif;
}
```

The `url()` is relative to `tokens.css`. Declare only the families you use, and point `--font-display` (and any other font token) at the family you chose, such as `"Source Serif 4", serif`; modules use the tokens (`font-family: var(--font-display)`). A family without an `@font-face` is the `font_not_declared` warning, and renders in whatever the machine has.

## 3. Credit

Append one row per font file to `assets/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`:

```
| shared/fonts/InterVariable.woff2 | Inter (release v4.1) | The Inter Project Authors | SIL OFL 1.1 (shared/fonts/Inter-LICENSE.txt) | https://github.com/rsms/inter |
| shared/fonts/SourceSerif4.woff2 | Source Serif 4 (release 4.005R) | Adobe | SIL OFL 1.1 (shared/fonts/SourceSerif4-LICENSE.md) | https://github.com/adobe-fonts/source-serif |
| shared/fonts/JetBrainsMono.ttf | JetBrains Mono (release v2.304) | The JetBrains Mono Project Authors | SIL OFL 1.1 (shared/fonts/JetBrainsMono-OFL.txt) | https://github.com/JetBrains/JetBrainsMono |
```

The OFL needs no credit in the video itself.

## When a download fails

Tell the user which font is missing and keep the generic family (`sans-serif`, `serif`, `monospace`) in its place. Never substitute a font from another source.
