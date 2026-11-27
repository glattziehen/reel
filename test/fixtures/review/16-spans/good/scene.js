export default {
  duration: 1,
  build({ root }) {
    const grid = root.querySelector(".grid");
    for (let i = 0; i < 1000; i++) {
      const span = document.createElement("span");
      span.textContent = String(i % 100);
      grid.append(span);
    }
  },
};
