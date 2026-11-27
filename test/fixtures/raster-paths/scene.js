// Entrances that leave text composited and unchanged afterwards: Chromium's
// LCD text and large-glyph raster vary by what was drawn before, not by t.
export default {
  duration: 2,
  build({ q, tl }) {
    tl.fromTo(q(".label"), { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.5 }, 0.2)
      .fromTo(q(".track"), { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0.2)
      .fromTo(q(".big"), { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.6 }, 0.4);
  },
};
