// The backdrop is ignored by git (large media), so the base borrows it.
export function Photo() {
  return <img src="/big/backdrop.png" style={{ width: 320, height: 180, display: "block" }} />;
}
