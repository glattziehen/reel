import { util } from "./util.js";
import { lib } from "./vendor/lib.js";

const example = 'import three from "three"';

export default {
  duration: 1,
  build({ root }) {
    root.querySelector("p").textContent = `${util} ${lib} ${example}`;
  },
};
