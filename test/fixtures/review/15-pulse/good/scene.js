export default {
  duration: 5,
  build({ root }) {
    const dot = root.querySelector(".dot");
    return {
      seek(t) {
        dot.style.scale = String(1 + 0.5 * Math.cos((t / 0.25) * 2 * Math.PI));
      },
    };
  },
};
