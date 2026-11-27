export default {
  duration: 2,
  build({ q, tl }) {
    tl.from(q(".rule"), { scaleX: 0.25, duration: 0.5, ease: "power2.out" }, 0);
    tl.from(q(".title"), { y: 24, opacity: 0, duration: 0.6, ease: "power2.out" }, 0.2);
    tl.from(q(".subtitle"), { y: 16, opacity: 0, duration: 0.6, ease: "power2.out" }, 0.5);
  },
};
