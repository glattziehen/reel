// x-slot is an authored shadow host, not a module: its slot shows the light text.
export default {
  duration: 1,
  build({ root }) {
    root.querySelector("x-slot").attachShadow({ mode: "open" }).innerHTML =
      '<p class="inside" style="margin: 0; color: #00f"><slot></slot></p>';
  },
};
