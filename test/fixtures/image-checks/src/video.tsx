import { useLayoutEffect } from "react";
import { Clip, Reel, useFrame } from "reel";
// Small enough for Vite to inline as a data: URL; it references a file all the same.
import badge from "./badge.svg";

// A stylesheet adopted by script, naming a file that does not exist.
function Adopted() {
  useLayoutEffect(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.c { background-image: url("/missing-c.png"); }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, []);
  return <div className="c" style={{ width: 10, height: 10 }} />;
}

// An inline style that names a missing file only after the first frame.
function Later() {
  const frame = useFrame();
  return (
    <div
      style={{
        width: 10,
        height: 10,
        ...(frame > 0 ? { backgroundImage: 'url("/missing-d.png")' } : {}),
      }}
    />
  );
}

// An element first rendered on frame 1, its style already set when it enters the tree.
function Mounted() {
  return useFrame() > 0 ? (
    <div style={{ width: 10, height: 10, backgroundImage: 'url("/missing-e.png")' }} />
  ) : null;
}

// spin.gif, still.gif, ok.png and pulse16.svg are written by the test.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={3}>
        <picture>
          <source srcSet="/missing-a.png" />
          <img alt="" />
        </picture>
        <img
          loading="lazy"
          srcSet="/missing-b.png 1x"
          src="/ok.png"
          alt=""
          style={{ position: "absolute", top: 4000 }}
        />
        <Adopted />
        <Later />
        <Mounted />
        {/* Stepped frame by frame in an <img>; a CSS image of it cannot be. */}
        <img src="/spin.gif" alt="" />
        <div style={{ backgroundImage: "url(/spin.gif)", width: 8, height: 8 }} />
        <img src="/still.gif" alt="" />
        <img src="/logo.svg" alt="" />
        <img src={badge} alt="" />
        {/* Written by the test in UTF-16, with a byte order mark. */}
        <img src="/pulse16.svg" alt="" />
        {/* A custom property keeps its URL unquoted, as written. */}
        <div
          style={{
            ["--bg" as string]: "url(/pulse.svg)",
            backgroundImage: "var(--bg)",
            width: 8,
            height: 8,
          }}
        />
      </Clip>
    </Reel>
  );
}
