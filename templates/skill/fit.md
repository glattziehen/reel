Read this when variable text must fit a fixed box.

## Text that fits its box

Text whose length you do not control (a quote, a name from data, a long translated line) spills out of a fixed box, a `text_overflow` note. Add `data-fit` to the element that holds it: reel shrinks its font size, once fonts have loaded, to the largest that fits the element's box.

```tsx
// src/scenes/quote.tsx
import { appear, useFrame } from "reel";

const quote = "Sign-ups doubled after we cut the form to three fields";

export function Quote() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", background: "#0f172a", color: "white" }}>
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
