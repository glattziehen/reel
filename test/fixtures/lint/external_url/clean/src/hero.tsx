// A link loads nothing; a data: URL is inline.
export function Hero() {
  return (
    <div>
      <a href="https://example.com">example.com</a>
      <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="" />
    </div>
  );
}

export function Quote() {
  return <p style={{ content: '"url(https://example.test/a)"' }}>Quote</p>;
}
