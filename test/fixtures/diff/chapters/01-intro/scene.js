export default {
  duration: 2,
  build({ q, tl }) {
    // Leaks into every module: a test edits it to show an unexpected change elsewhere.
    document.documentElement.style.setProperty("--accent", "#f43f5e");
    tl.fromTo(q(".box"), { x: 0 }, { x: 260, duration: 2, ease: "none" }, 0);
  },
};
