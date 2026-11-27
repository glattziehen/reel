export default {
  duration: 1,
  build({ root }) {
    root.querySelector("p").dataset.note = "onload";
  },
};
