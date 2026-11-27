export const expect = [{ keepsMoving: ".square", maxStatic: 1 }];

export default {
  duration: 4,
  build({ root }) {
    const square = root.querySelector(".square");
    return {
      seek(t) {
        square.style.rotate = `${Math.floor(t / 0.5) * 90}deg`;
      },
    };
  },
};
