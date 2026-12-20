import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function makeIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const pad = Math.floor(size * 0.14);
  const inner = Math.floor(size * 0.28);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const idx = row + 1 + x * 4;
      const inBox = x >= pad && x < size - pad && y >= pad && y < size - pad;
      const inCenter = x >= inner && x < size - inner && y >= inner && y < size - inner;
      const isDiag = Math.abs(x - y) < Math.max(1, size * 0.08) || Math.abs(x + y - (size - 1)) < Math.max(1, size * 0.08);
      let r = 15, g = 20, b = 25, a = 255;
      if (inBox) { r = 29; g = 155; b = 240; }
      if (inCenter) { r = 15; g = 20; b = 25; }
      if (inCenter && isDiag) { r = 231; g = 233; b = 234; }
      raw[idx] = r; raw[idx + 1] = g; raw[idx + 2] = b; raw[idx + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

mkdirSync("public/icons", { recursive: true });
for (const s of [16, 48, 128]) {
  writeFileSync(`public/icons/icon-${s}.png`, makeIconPng(s));
}
console.log("Generated icons: 16, 48, 128");
