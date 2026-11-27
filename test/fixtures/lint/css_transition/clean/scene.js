export default {
  duration: 1,
  build({ root, q, tl }) {
    const transition = "opacity 1s";
    root.querySelector("p").dataset.transition = transition;
    root.querySelector("p").style.transition = "none";
    tl.to(q("p"), { opacity: 0, duration: 1 });
  },
};
