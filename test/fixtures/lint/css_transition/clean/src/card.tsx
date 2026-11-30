// A plain object's `transition` is data, and a component's style prop is its own.
const settings = { transition: "opacity 1s" };
const animated = { opacity: 0.5, transition: "opacity 1s" };

function Panel(props: { style: { transition: string } }) {
  return <p>{props.style.transition.length}</p>;
}

// A parameter that is not an element: its `style` is a property like any other.
function configure(options: { style: { transition: string } }) {
  options.style.transition = "opacity 1s";
}

export function Card() {
  configure({ style: { transition: "" } });
  return (
    <div style={{ transition: "none", opacity: 0.5 }}>
      <Panel style={{ transition: "opacity 1s" }} />
      <div style={{ ...animated, transition: "none" }} />
      {settings.transition}
    </div>
  );
}
