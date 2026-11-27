// Preloaded into the CLI by a determinism test (`node --import`): every read
// of a file named `alternating.js` serves the next of two versions, so two
// page loads always build differently. Both versions have the file's length.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";

const original = fs.createReadStream;
let reads = 0;
fs.createReadStream = function (path, ...rest) {
  if (!String(path).endsWith("alternating.js")) return original.call(this, path, ...rest);
  const left = reads++ % 2 === 0 ? " 40" : "160";
  return Readable.from([Buffer.from(`export const left = ${left};\n`)]);
};
syncBuiltinESMExports();
