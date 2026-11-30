import { theme } from "../theme";

export function Middle() {
  return (
    <div style={{ position: "absolute", inset: 0, background: "#14532d" }}>
      <div
        style={{
          position: "absolute",
          left: 16,
          top: 16,
          width: 40,
          height: 40,
          borderRadius: 20,
          background: theme.accent,
        }}
      />
    </div>
  );
}
