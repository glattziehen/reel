export default {
  duration: 4,
  build({ q, tl }) {
    tl.fromTo(q(".photo"), { scale: 1 }, { scale: 1.08, duration: 4, ease: "none" }, 0).from(
      q(".third"),
      { x: -300, opacity: 0, duration: 0.6, ease: "power2.out" },
      0.4,
    );
  },
};
