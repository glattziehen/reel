export default {
  duration: 5,
  build({ q, tl }) {
    tl.from(q(".heading"), { opacity: 0, y: 30, duration: 0.5 }, 0)
      .from(q(".col h2"), { opacity: 0, duration: 0.4, stagger: 0.2 }, 0.4)
      .from(q("li"), { opacity: 0, x: -40, duration: 0.4, stagger: 0.5 }, 0.9);
  },
};
