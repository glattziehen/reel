// requestAnimationFrame(draw) in a comment is not a call.
const note = "setTimeout(fn, 0)";

export default {
  duration: 1,
  build({ root }) {
    const setTimeout = (fn) => fn();
    const scheduler = { requestAnimationFrame: () => {} };
    return {
      seek(t) {
        setTimeout(() => (root.querySelector("p").textContent = `${note} ${t}`));
        scheduler.requestAnimationFrame();
      },
    };
  },
};
