export default {
  duration: 1,
  build() {
    throw new Error("broken build");
  },
};
