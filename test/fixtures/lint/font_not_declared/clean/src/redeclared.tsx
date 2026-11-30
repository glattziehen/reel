// A var declared again: lint cannot tie the add to the face, so it counts.
var face = new FontFace("Redeclared", "url(/redeclared.woff2)");
// oxlint-disable-next-line no-redeclare, no-unassigned-vars
var face: FontFace;
document.fonts.add(face);

export const label = <p style={{ fontFamily: "Redeclared" }}>Label</p>;
