// The same entrance and drift one after the other: each tween owns x alone
// while it runs, so every seek path draws the same frame.
export default {
  duration: 3,
  build({ q, tl }) {
    tl.from(q(".box"), { x: -100, duration: 1, ease: "none" }, 1);
    tl.to(q(".box"), { x: 60, duration: 1, ease: "none" }, 2);
  },
};
