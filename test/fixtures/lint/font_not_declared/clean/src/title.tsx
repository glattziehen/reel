// Declared from code: the family is known to the page.
void new FontFace("Display", "url(/display.woff2)");

export function Title() {
  return <h1 style={{ fontFamily: "Display, serif" }}>Title</h1>;
}
