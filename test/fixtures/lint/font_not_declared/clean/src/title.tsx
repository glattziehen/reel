import { exported } from "./faces";

// Declared from code: a face added to document.fonts renders. Lint cannot
// follow every way there, so a face whose value goes anywhere else counts.
document.fonts.add(new FontFace("Display", "url(/display.woff2)"));
const caption = new FontFace("Caption", "url(/caption.woff2)");
void caption.load().then(() => document.fonts.add(caption));
void new FontFace("Label", "url(/label.woff2)").load().then((face) => document.fonts.add(face));
export const shared = new FontFace("Shared", "url(/shared.woff2)");

document.fonts.add(exported);

export function Title() {
  return (
    <>
      <h1 style={{ fontFamily: "Display, serif" }}>Title</h1>
      <p style={{ fontFamily: "Caption" }}>Caption</p>
      <p style={{ fontFamily: "Label" }}>Label</p>
      <p style={{ fontFamily: "Shared" }}>Shared</p>
      <p style={{ fontFamily: "Exported" }}>Exported</p>
    </>
  );
}
