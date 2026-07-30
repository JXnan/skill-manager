#!/usr/bin/env node
// 生成应用图标源图（1024×1024 PNG）：深色圆角方块 + 白色链环。
// 手写 PNG 编码是为了不引入任何图形依赖——图标只有这一处需要，
// 拉一个 sharp/canvas 进来不值当。生成后交给 `tauri icon` 切各尺寸。

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const S = 1024;
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../src-tauri/icon-source.png");

const BG = [24, 24, 27]; // STYLE.md 的 primary #18181b
const FG = [250, 250, 250];

const px = Buffer.alloc(S * S * 4);
const set = (x, y, [r, g, b], a = 255) => {
  const i = (y * S + x) * 4;
  // 与已有像素做 alpha 混合，边缘才不会有锯齿
  const prev = px[i + 3] / 255;
  const na = a / 255;
  const o = na + prev * (1 - na);
  if (o === 0) return;
  px[i] = (r * na + px[i] * prev * (1 - na)) / o;
  px[i + 1] = (g * na + px[i + 1] * prev * (1 - na)) / o;
  px[i + 2] = (b * na + px[i + 2] * prev * (1 - na)) / o;
  px[i + 3] = o * 255;
};

// 圆角方块底
const R = S * 0.22;
const inset = S * 0.06;
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const dx = Math.max(inset + R - x, 0, x - (S - inset - R));
    const dy = Math.max(inset + R - y, 0, y - (S - inset - R));
    const d = Math.hypot(dx, dy);
    if (x < inset || x > S - inset || y < inset || y > S - inset) continue;
    const a = d <= R ? 255 : d <= R + 1.5 ? 255 * (1 - (d - R) / 1.5) : 0;
    if (a > 0) set(x, y, BG, a);
  }
}

// 两个交扣的圆环 = 链接
const ring = (cx, cy, rOuter, rInner) => {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > rInner - 1.5 && d < rOuter + 1.5) {
        let a = 255;
        if (d < rInner) a = 255 * ((d - (rInner - 1.5)) / 1.5);
        else if (d > rOuter) a = 255 * (1 - (d - rOuter) / 1.5);
        set(x, y, FG, a);
      }
    }
  }
};
const w = S * 0.055;
ring(S * 0.4, S * 0.5, S * 0.2 + w / 2, S * 0.2 - w / 2);
ring(S * 0.6, S * 0.5, S * 0.2 + w / 2, S * 0.2 - w / 2);

// ---- PNG 封装 ----
const raw = Buffer.alloc((S * 4 + 1) * S);
for (let y = 0; y < S; y++) {
  raw[y * (S * 4 + 1)] = 0; // filter: none
  px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
);
console.log(`✓ ${OUT}`);
