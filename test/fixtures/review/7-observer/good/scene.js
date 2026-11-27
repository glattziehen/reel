export default {
  duration: 2,
  build({ root, q, tl }) {
    // Moves the mark whenever anything writes a style attribute: a page that reacts to its DOM.
    const mark = root.querySelector(".mark");
    let moved = 0;
    new MutationObserver(() => {
      moved += 40;
      mark.style.translate = `${moved}px 0`;
    }).observe(root.querySelector("h1"), { attributes: true, attributeFilter: ["style"] });
    tl.fromTo(q(".wrap"), { y: 0 }, { y: 20, duration: 2, ease: "none" }, 0);
  },
};
