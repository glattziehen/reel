// Draws with a canvas instead of the GSAP timeline: build returns its own seek.
export default {
  duration: 1,
  build({ root }) {
    const context = root.querySelector("canvas").getContext("2d");
    return {
      seek(t) {
        context.fillStyle = "#000";
        context.fillRect(0, 0, 320, 180);
        context.fillStyle = "#fff";
        context.fillRect(Math.round(t * 280), 70, 40, 40);
      },
    };
  },
};
