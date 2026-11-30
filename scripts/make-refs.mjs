// Turn four reference photos into the base64 files the Worker bundles (src/refs/ref1-4.b64).
// Usage: node scripts/make-refs.mjs path/to/photos   (expects ref1.jpg ... ref4.jpg)
// It strips EXIF/XMP metadata (APP1 segments, which hold GPS and camera data) as it goes.
// Use clear, well-lit JPEGs of one person, about 1024px on the long side: a front-facing
// headshot, a three-quarter view, and two full or half-body shots.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: node scripts/make-refs.mjs <folder with ref1.jpg ... ref4.jpg>");
  process.exit(2);
}

// Copy a JPEG segment by segment, dropping APP1 (EXIF/XMP), until the image data starts.
function stripApp1(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error("not a JPEG");
  const out = [buf.subarray(0, 2)];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error(`bad JPEG marker at ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xda) { out.push(buf.subarray(i)); break; } // start of scan: copy the rest
    const len = buf.readUInt16BE(i + 2);
    if (marker !== 0xe1) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return Buffer.concat(out);
}

mkdirSync("src/refs", { recursive: true });
for (const n of [1, 2, 3, 4]) {
  const file = path.join(dir, `ref${n}.jpg`);
  const clean = stripApp1(readFileSync(file));
  writeFileSync(`src/refs/ref${n}.b64`, clean.toString("base64"));
  console.log(`src/refs/ref${n}.b64  (${Math.round(clean.length / 1024)} KB)`);
}
