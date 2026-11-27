import { start } from "./helper.js";

export default {
  duration: 1,
  build({ root, q }) {
    start(root);
    const video = root.getElementById("clip");
    const [music] = q("audio");
    return {
      seek(t) {
        video.currentTime = t; // expect
        music.play(); // expect
        root.querySelector("#clip").pause(); // expect
        q("video").forEach((clip) => clip.play()); // expect
        for (const track of root.querySelectorAll(".music, audio")) track.autoplay = true; // expect
      },
    };
  },
};
