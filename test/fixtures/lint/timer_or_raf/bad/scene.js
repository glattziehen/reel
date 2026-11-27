const later = window.setTimeout; // expect

export default {
  duration: 1,
  build({ root }) {
    setInterval(() => {}, 100); // expect
    later(() => {}, 0);
    return {
      seek(t) {
        // A custom seek must draw before it resolves; a frame callback never comes.
        requestAnimationFrame(() => (root.querySelector("p").textContent = String(t))); // expect
      },
    };
  },
};
