// A namespace body is code lint's scope walk does not enter.
const face = new FontFace("Namespaced", "url(/namespaced.woff2)");
namespace Fonts {
  document.fonts.add(face);
}
void Fonts;
await face.load();

export const label = <p style={{ fontFamily: "Namespaced" }}>Label</p>;
