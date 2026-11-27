export default {
  duration: 3,
  build({ q, tl }) {
    tl.fromTo(
      q("h1"),
      { filter: "blur(28px)" },
      { filter: "blur(0px)", duration: 1.2, ease: "power2.out" },
      0,
    );
  },
};
