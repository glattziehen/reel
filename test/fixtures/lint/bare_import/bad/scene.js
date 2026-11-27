import * as THREE from "three"; // expect
export { debounce } from "lodash-es"; // expect
import "/vendor/lib.js"; // expect

export default {
  duration: 1,
  async build() {
    const d3 = await import("d3"); // expect
    return { seek: () => d3.select(THREE) };
  },
};
