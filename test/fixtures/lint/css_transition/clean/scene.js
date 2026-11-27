export default {
  build({ root, q, tl }) {
    const transition = "opacity 1s";
    root.querySelector("p").dataset.transition = transition;
    root.querySelector("p").style.transition = "none";
    const fake = { style: {} };
    fake.style.transition = "opacity 1s";
    tl.to(q("p"), { opacity: 0, duration: 1 });
  },
};
