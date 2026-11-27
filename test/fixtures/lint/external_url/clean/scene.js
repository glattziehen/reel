const home = "https://example.com";

export default {
  duration: 1,
  build({ root }) {
    root.querySelector("a").title = home;
  },
};
