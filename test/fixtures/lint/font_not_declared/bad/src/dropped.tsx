// Faces never added to document.fonts: the page renders a fallback.
const face = new FontFace("Loaded Only", "url(/loaded.woff2)");
void face.load();
new FontFace("Discarded", "url(/discarded.woff2)");

export const one = <h1 style={{ fontFamily: "Loaded Only" }}>One</h1>; // expect
export const two = <h1 style={{ fontFamily: "Discarded" }}>Two</h1>; // expect
