Read this when you need to interpret an inspect range report.

## Checking motion as text

`npm run -s reel -- inspect --range 0-30` prints, per element, where it shows and how its box, opacity and text change over those frames; add `--source src/scenes/stats.tsx` or `--clip stats` to see only those elements. Use it to check an entrance, a stagger or whether two elements collide, before looking at a sheet.

```
f0-30 · 0.00-1.00s · 5 elements, 5 change
…
src/scenes/stats.tsx:18#2 div · stats · "Teams: 0"
  f7      x 743 y 572 w 434 h 102 opacity 0.08
  f7-30   x 743→742→719  y 572→552→547  w 434→436→482  opacity 0.08→0.79→1  text "Teams: 0" … f30 "Teams: 212" (18 changes)
```

- A block per element: its JSX line (`#2`: the second element that line draws), tag, clip and text. Elements from one line that change alike share a block (`#1-6 … ×6`), with the values they differ in as a span (`x 62…512`).
- A line with every value is where the element shows: at the range's start, where it appears, or where it comes back; its frames are those it holds them. A move line gives only the values that change, at its first, middle and last frame. The middle shows how much of the change falls in each half: most in the first reads as an ease-out. An overshoot is two moves that meet at the turn. A text that changes during a move is listed with the frame each starts on (`text "A", f35 "B"`), or, past four, as its first and last and the count. `gone` is where it stops showing; an element removed from a list is `gone`, and the others keep their names. Frames between lines hold still.
- `--json` gives every element's runs of equal values frame by frame, rounded as the text view rounds them, for exact comparisons.
