import type { IncomingMessage } from "node:http";

/**
 * Whether the viewer's own page posts JSON. A form on another site can post
 * here too, but neither from this origin nor as JSON.
 */
export function isViewerPost(
  request: IncomingMessage,
  isOwnOrigin: (request: IncomingMessage) => boolean,
): boolean {
  return (
    request.method === "POST" &&
    isOwnOrigin(request) &&
    request.headers["content-type"] === "application/json"
  );
}

/** A request's body as text, up to a megabyte: far more than a review's comments. */
export async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  // Read to the end, keeping nothing past the limit: an answer sent before
  // the body has arrived resets the connection under the client's write.
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes <= 1 << 20) chunks.push(chunk);
  }
  if (bytes > 1 << 20) throw new Error("request too large");
  // Decoded once: a character split across chunks stays whole.
  return Buffer.concat(chunks).toString("utf8");
}
