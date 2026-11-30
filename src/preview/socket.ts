// The smallest WebSocket server the viewer needs (RFC 6455): the server sends
// JSON text frames; from the browser it only answers pings and closes. Node
// has a WebSocket client but no server, and this is less than a dependency.
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";

export type Client = {
  send(message: unknown): void;
  close(): void;
};

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * Completes the handshake and returns the client; `undefined`, with the
 * socket destroyed, for a request that is not a WebSocket upgrade.
 */
export function accept(
  request: IncomingMessage,
  socket: Socket,
  onClose: () => void,
): Client | undefined {
  const key = request.headers["sec-websocket-key"];
  if (request.headers.upgrade?.toLowerCase() !== "websocket" || typeof key !== "string") {
    socket.destroy();
    return undefined;
  }
  const digest = createHash("sha1")
    .update(key + GUID)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${digest}\r\n\r\n`,
  );
  socket.setNoDelay(true);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    socket.end(frame(0x8, Buffer.alloc(0)));
    onClose();
  };
  let pending = Buffer.alloc(0);
  socket.on("data", (data: Buffer) => {
    pending = Buffer.concat([pending, data]);
    for (let read = parse(pending); read !== undefined; read = parse(pending)) {
      pending = pending.subarray(read.size);
      if (read.opcode === 0x8) close();
      else if (read.opcode === 0x9) socket.write(frame(0xa, read.payload));
    }
  });
  socket.on("error", () => {});
  socket.on("close", () => {
    if (!closed) {
      closed = true;
      onClose();
    }
  });
  return {
    send(message) {
      if (!closed) socket.write(frame(0x1, Buffer.from(JSON.stringify(message))));
    },
    close() {
      close();
      socket.destroySoon();
    },
  };
}

/** An unmasked, final frame, as a server sends it. */
function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  const head =
    length < 126
      ? Buffer.from([0x80 | opcode, length])
      : length < 65536
        ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff])
        : Buffer.concat([Buffer.from([0x80 | opcode, 127]), bigEndian(length)]);
  return Buffer.concat([head, payload]);
}

function bigEndian(length: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(length));
  return bytes;
}

/** The first complete frame in `data`, unmasked; `undefined` until it has arrived. */
function parse(data: Buffer): { opcode: number; payload: Buffer; size: number } | undefined {
  if (data.length < 2) return undefined;
  const opcode = data[0]! & 0x0f;
  const masked = (data[1]! & 0x80) !== 0;
  let length = data[1]! & 0x7f;
  let at = 2;
  if (length === 126) {
    if (data.length < 4) return undefined;
    length = data.readUInt16BE(2);
    at = 4;
  } else if (length === 127) {
    if (data.length < 10) return undefined;
    length = Number(data.readBigUInt64BE(2));
    at = 10;
  }
  const mask = masked ? data.subarray(at, at + 4) : undefined;
  if (masked) at += 4;
  if (data.length < at + length) return undefined;
  const payload = Buffer.from(data.subarray(at, at + length));
  if (mask !== undefined) for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!;
  return { opcode, payload, size: at + length };
}
