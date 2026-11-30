// A bar outside every clip, over all of them.
export function Bar() {
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        width: 320,
        height: 4,
        background: "#64748b",
      }}
    />
  );
}
