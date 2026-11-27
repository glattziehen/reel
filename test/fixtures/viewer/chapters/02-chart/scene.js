// The note drifts while a from() entrance overlaps the drift on the same
// property: the frame then depends on the seek path, which the determinism
// check reports.
export default {
  duration: 3,
  build({ q, tl }) {
    tl.from(q(".heading"), { opacity: 0, y: 12, duration: 0.4 }, 0);
    tl.from(q(".bar"), { scaleY: 0, duration: 0.8, stagger: 0.12, ease: "power2.out" }, 0.2);
    tl.to(q(".note"), { x: 40, duration: 3, ease: "none" }, 0);
    tl.from(q(".note"), { x: -60, duration: 1, ease: "none" }, 1.2);
  },
};
