// Turned off by a later spread, or by a value that is surely falsy.
export function Spread() {
  return (
    <div>
      <video muted autoPlay {...{ autoPlay: false }} />
      <video muted autoPlay={undefined} />
      <video muted autoPlay={null} />
    </div>
  );
}
