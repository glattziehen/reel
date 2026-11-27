// A from() entrance that overlaps a drift on the same property. GSAP renders
// overlapping tweens in time order when the playhead moves forward and in
// reverse order when it moves back, so the later-rendered tween wins: x at
// t = 1.5 depends on the direction the page arrived from.
export default {
  duration: 3,
  build({ q, tl }) {
    tl.to(q(".box"), { x: 60, duration: 3, ease: "none" }, 0);
    tl.from(q(".box"), { x: -100, duration: 1, ease: "none" }, 1);
  },
};
