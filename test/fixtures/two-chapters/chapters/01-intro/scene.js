export default {
  duration: 2,
  build({ q, tl }) {
    tl.fromTo(q(".box"), { x: 0 }, { x: 260, duration: 2, ease: "power2.inOut" }, 0);
  },
};
