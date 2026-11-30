// A plain object's `transition` is data, and a component's style prop is its own.
const settings = { transition: "opacity 1s" };

function Panel(props: { style: { transition: string } }) {
  return <p>{props.style.transition.length}</p>;
}

export function Card() {
  return (
    <div style={{ transition: "none", opacity: 0.5 }}>
      <Panel style={{ transition: "opacity 1s" }} />
      {settings.transition}
    </div>
  );
}
