import type { IncomingMessage, ServerResponse } from "node:http";

/** Why a request is not served: `status` and the message its page shows. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The JSON that `root`'s own viewer page posted, its fields still unchecked;
 * throws a `Refusal` for anything else. A form on another site can post here
 * too, but neither from this origin nor as JSON.
 */
export async function readPost<T extends { project: string }>(
  request: IncomingMessage,
  root: string,
  isOwnOrigin: (request: IncomingMessage) => boolean,
): Promise<Partial<Record<keyof T, unknown>>> {
  if (
    request.method !== "POST" ||
    !isOwnOrigin(request) ||
    request.headers["content-type"] !== "application/json"
  ) {
    throw new Refusal(403, "only the viewer may post here");
  }
  let body: Partial<Record<keyof T, unknown>> | null;
  try {
    body = JSON.parse(await readBody(request)) as typeof body;
  } catch {
    throw new Refusal(400, "the request is not JSON");
  }
  if (typeof body?.project !== "string") throw new Refusal(400, "the request names no project");
  // A tab left open on another project whose preview used this port.
  if (body.project !== root) {
    throw new Refusal(409, "this page shows another project; reload it");
  }
  return body;
}

/** Answers with why a request failed, unless its answer has begun. */
export function replyError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) return;
  response
    .writeHead(error instanceof Refusal ? error.status : 500, {
      "content-type": "application/json",
    })
    .end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
}

/** A request's body as text, up to a megabyte: far more than a review's comments. */
async function readBody(request: IncomingMessage): Promise<string> {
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
