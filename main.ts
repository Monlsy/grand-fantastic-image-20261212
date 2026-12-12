// The Grand Fantastic Image — make.fun entry.
//
// The program draws one fantastic picture with no people anywhere in
// it, and writes it to $MAKEFUN_OUTPUT_DIR/entry.png (the file the
// sealed gate reads): a colossal sky-whale gliding through a twilight
// sky past floating islands whose waterfalls pour upward, lanterns
// drifting on the wind, and a dark pine ridge below.
//
// Everything is painted procedurally in this file with a seeded
// generator and a small hand-written PNG encoder (node:zlib only, no
// dependencies, no network, no input files). Deterministic by design:
// two runs produce byte-identical output.

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const W = 768;
const H = 768;

// ---------------------------------------------------------------- seed
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261212);

// ---------------------------------------------------------------- pixels
const px = new Uint8Array(W * H * 3);

function setPx(x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = r;
  px[i + 1] = g;
  px[i + 2] = b;
}

// Blend a colour over the pixel with alpha 0..1.
function blendPx(
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  if (x < 0 || x >= W || y < 0 || y >= H || a <= 0) return;
  if (a >= 1) return setPx(x, y, r, g, b);
  const i = (y * W + x) * 3;
  px[i] = px[i] + (r - px[i]) * a;
  px[i + 1] = px[i + 1] + (g - px[i + 1]) * a;
  px[i + 2] = px[i + 2] + (b - px[i + 2]) * a;
}

type RGB = [number, number, number];

function lerp(c1: RGB, c2: RGB, t: number): RGB {
  return [
    c1[0] + (c2[0] - c1[0]) * t,
    c1[1] + (c2[1] - c1[1]) * t,
    c1[2] + (c2[2] - c1[2]) * t,
  ];
}

// Soft-edged filled circle: radius r, edge feather f.
function softCircle(
  cx: number,
  cy: number,
  r: number,
  c: RGB,
  a: number,
  feather = 1.5,
): void {
  const x0 = Math.max(0, Math.floor(cx - r - feather));
  const x1 = Math.min(W - 1, Math.ceil(cx + r + feather));
  const y0 = Math.max(0, Math.floor(cy - r - feather));
  const y1 = Math.min(H - 1, Math.ceil(cy + r + feather));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > r + feather) continue;
      const k = d <= r ? 1 : 1 - (d - r) / feather;
      blendPx(x, y, c[0], c[1], c[2], a * k);
    }
  }
}

// Axis-aligned filled ellipse with soft edge.
function softEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  a: number,
  feather = 2,
): void {
  const x0 = Math.max(0, Math.floor(cx - rx - feather));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx + feather));
  const y0 = Math.max(0, Math.floor(cy - ry - feather));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry + feather));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / (rx + feather);
      const dy = (y - cy) / (ry + feather);
      const d = Math.hypot(dx, dy);
      if (d > 1) continue;
      const inner = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const k = inner <= 1 ? 1 : 1 - (d - 1) * ((rx + feather) / feather) * 0.5;
      blendPx(x, y, c[0], c[1], c[2], a * Math.max(0, Math.min(1, k)));
    }
  }
}

// Rotated ellipse, painted by sampling its bounding box.
function rotEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  c: RGB,
  a: number,
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const bx = Math.abs(rx * cos) + Math.abs(ry * sin);
  const by = Math.abs(rx * sin) + Math.abs(ry * cos);
  const x0 = Math.max(0, Math.floor(cx - bx - 2));
  const x1 = Math.min(W - 1, Math.ceil(cx + bx + 2));
  const y0 = Math.max(0, Math.floor(cy - by - 2));
  const y1 = Math.min(H - 1, Math.ceil(cy + by + 2));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      const d = u * u + v * v;
      if (d > 1) continue;
      const k = d < 0.85 ? 1 : 1 - (Math.sqrt(d) - 0.92) / 0.08;
      blendPx(x, y, c[0], c[1], c[2], a * Math.max(0, Math.min(1, k)));
    }
  }
}

// ---------------------------------------------------------------- sky
const SKY_TOP: RGB = [16, 20, 52];
const SKY_MID: RGB = [64, 48, 104];
const SKY_LOW: RGB = [196, 96, 84];
const SKY_HORIZON: RGB = [248, 176, 110];

for (let y = 0; y < H; y++) {
  const t = y / (H - 1);
  let c: RGB;
  if (t < 0.45) c = lerp(SKY_TOP, SKY_MID, t / 0.45);
  else if (t < 0.78) c = lerp(SKY_MID, SKY_LOW, (t - 0.45) / 0.33);
  else c = lerp(SKY_LOW, SKY_HORIZON, (t - 0.78) / 0.22);
  for (let x = 0; x < W; x++) setPx(x, y, c[0], c[1], c[2]);
}

// ---------------------------------------------------------------- stars
for (let i = 0; i < 420; i++) {
  const x = rand() * W;
  const y = rand() * H * 0.55;
  const b = 140 + rand() * 115;
  const s = rand();
  const r = s < 0.85 ? 1 : 2;
  if (r === 1) {
    blendPx(Math.round(x), Math.round(y), b, b, Math.min(255, b + 20), 0.9);
  } else {
    softCircle(x, y, 1.6, [b, b, 255], 0.9);
  }
}

// ---------------------------------------------------------------- moon
softCircle(618, 108, 66, [250, 226, 190], 0.28, 26);
softCircle(618, 108, 44, [252, 238, 214], 0.95, 3);
softCircle(606, 96, 9, [228, 210, 188], 0.5, 2);
softCircle(630, 118, 6, [228, 210, 188], 0.45, 2);
softCircle(614, 124, 4, [228, 210, 188], 0.4, 2);

// ---------------------------------------------------------------- sky-whale
// Spine of the whale: a gentle arc from lower-left head to upper-right tail.
function spine(t: number): [number, number] {
  // Quadratic bezier: head (150, 470) -> control (400, 300) -> tail (640, 300)
  const x = (1 - t) * (1 - t) * 150 + 2 * (1 - t) * t * 400 + t * t * 640;
  const y = (1 - t) * (1 - t) * 470 + 2 * (1 - t) * t * 300 + t * t * 300;
  return [x, y];
}
function bodyRadius(t: number): number {
  // Thickest near the head third, tapering to the tail stock.
  if (t < 0.25) return 34 + t * 220;
  return 89 - (t - 0.25) * 96;
}
const WHALE_TOP: RGB = [38, 52, 104];
const WHALE_BELLY: RGB = [126, 150, 196];
// Body: overlapping discs along the spine, top colour first.
for (let i = 0; i <= 60; i++) {
  const t = i / 60;
  const [x, y] = spine(t);
  softCircle(x, y, bodyRadius(t), WHALE_TOP, 1, 2);
}
// Belly: a second, lower, lighter pass, narrower than the body.
for (let i = 0; i <= 60; i++) {
  const t = i / 60;
  const [x, y] = spine(t);
  softCircle(x, y + bodyRadius(t) * 0.42, bodyRadius(t) * 0.62, WHALE_BELLY, 0.85, 3);
}
// Warm horizon light washing the belly's underside.
for (let i = 0; i <= 60; i++) {
  const t = i / 60;
  const [x, y] = spine(t);
  softCircle(
    x,
    y + bodyRadius(t) * 0.72,
    bodyRadius(t) * 0.34,
    [244, 164, 110],
    0.35,
    4,
  );
}
// Tail flukes: two swept lobes at the tail end.
rotEllipse(668, 262, 58, 16, -0.62, WHALE_TOP, 1);
rotEllipse(664, 330, 52, 15, 0.55, WHALE_TOP, 1);
// Pectoral fin, reaching down into the light.
rotEllipse(330, 452, 74, 18, 0.5, WHALE_TOP, 1);
rotEllipse(330, 452, 74, 18, 0.5, WHALE_BELLY, 0.25);
// Dorsal ridge: a low fin along the back.
rotEllipse(430, 296, 46, 12, -0.18, WHALE_TOP, 1);
// Eye: small, dark, with a catch-light. No people, only the whale.
softCircle(178, 448, 5.5, [10, 12, 26], 1, 1);
softCircle(176.5, 446, 1.6, [255, 244, 220], 0.95, 1);
// Mouth line, a faint short curve under the head.
for (let i = 0; i <= 24; i++) {
  const t = i / 24;
  const x = 146 + t * 40;
  const y = 480 + Math.sin(t * Math.PI) * 3.5;
  softCircle(x, y, 1.8, [20, 26, 58], 0.8, 1);
}
// Bioluminescent spots along the flank, glowing cyan.
for (let i = 0; i < 46; i++) {
  const t = 0.06 + rand() * 0.8;
  const [x, y] = spine(t);
  const spread = bodyRadius(t) * (rand() - 0.5) * 1.1;
  const sx = x + (rand() - 0.5) * 26;
  const sy = y + spread;
  const r = 1.5 + rand() * 3.2;
  softCircle(sx, sy, r * 2.6, [90, 220, 230], 0.16, 4);
  softCircle(sx, sy, r, [150, 240, 245], 0.95, 1);
}

// ---------------------------------------------------------------- islands
function island(
  cx: number,
  cy: number,
  w: number,
  h: number,
  haze: number,
  withFall: boolean,
): void {
  // Inverted rock: wide flat top, tapering to a point below.
  const ROCK: RGB = [26 + haze * 60, 24 + haze * 50, 52 + haze * 60];
  const TOP: RGB = [44 + haze * 70, 52 + haze * 60, 66 + haze * 60];
  // Top meadow.
  softEllipse(cx, cy, w / 2, h * 0.17, TOP, 1, 3);
  // Rock body, stacked tapering ellipses.
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const y = cy + h * 0.08 + t * h * 0.88;
    const rw = (w / 2) * (1 - t * 0.94) * (1 - t * 0.1);
    softEllipse(cx, y, rw, h * 0.13, ROCK, 1, 3);
  }
  // Warm rim light along the top edge.
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    const x = cx - w / 2 + t * w;
    const y = cy - h * 0.1 + Math.sin(t * Math.PI) * h * 0.05;
    softCircle(x, y, 1.2, [250, 178, 118], 0.35, 1.5);
  }
  // Pines: short wide layered triangles on the meadow.
  const trees = Math.round(w / 26);
  for (let i = 0; i < trees; i++) {
    const tx = cx - w / 2 + 12 + rand() * (w - 24);
    const th = 8 + rand() * 8;
    const tw = 10 + rand() * 6;
    for (let yy = 0; yy < th; yy++) {
      const half = (tw * (1 - yy / th)) / 2 + 0.5;
      for (let xx = -half; xx <= half; xx++) {
        blendPx(Math.round(tx + xx), Math.round(cy - h * 0.08 - th + yy), 14, 22, 34, 0.95);
      }
    }
  }
  // The impossible touch: a waterfall that pours UPWARD from the
  // island's tip into the sky, fading as it rises.
  if (withFall) {
    const tipY = cy + h * 0.96;
    for (let yy = 0; yy < 170; yy++) {
      const y = tipY - yy;
      const fade = 1 - yy / 170;
      const wob = Math.sin(yy * 0.11) * 3;
      for (let xx = -5; xx <= 5; xx++) {
        const a = fade * (0.8 - Math.abs(xx) * 0.13) * (0.6 + 0.4 * Math.sin(yy * 0.35 + xx));
        blendPx(Math.round(cx + wob + xx), Math.round(y), 175, 228, 242, Math.max(0, a));
      }
      // Bright core.
      blendPx(Math.round(cx + wob), Math.round(y), 215, 242, 250, fade * 0.7);
    }
    softCircle(cx, tipY - 170, 16, [175, 228, 242], 0.35, 8);
  }
}

// Far islands, hazed by distance.
island(96, 600, 150, 80, 0.55, false);
island(690, 560, 120, 64, 0.45, false);
// Near islands with upward waterfalls.
island(150, 648, 210, 120, 0.05, true);
island(596, 668, 240, 130, 0, true);

// ---------------------------------------------------------------- lanterns
for (let i = 0; i < 14; i++) {
  const x = 40 + rand() * (W - 80);
  const y = 180 + rand() * 380;
  const r = 3 + rand() * 4;
  softCircle(x, y, r * 4, [255, 170, 90], 0.18, 6);
  softCircle(x, y, r, [255, 196, 120], 0.95, 2);
  softCircle(x, y - r * 0.4, r * 0.4, [255, 240, 200], 0.9, 1);
}

// ---------------------------------------------------------------- mist bands
for (let b = 0; b < 3; b++) {
  const baseY = 540 + b * 52;
  for (let y = 0; y < 26; y++) {
    const yy = baseY + y;
    if (yy >= H) continue;
    const band = Math.sin((y / 26) * Math.PI) * 0.10;
    for (let x = 0; x < W; x++) {
      const wob = Math.sin(x * 0.012 + b * 2.1) * 5;
      const a = band * (0.7 + 0.3 * Math.sin(x * 0.02 + y));
      blendPx(x, yy + Math.round(wob * 0.3), 214, 178, 200, Math.max(0, a));
    }
  }
}

// ---------------------------------------------------------------- foreground ridge
for (let x = 0; x < W; x++) {
  const ridge = 712 + Math.sin(x * 0.008) * 14 + Math.sin(x * 0.021 + 1.7) * 7;
  for (let y = Math.floor(ridge); y < H; y++) {
    const d = (y - ridge) / (H - ridge);
    blendPx(x, y, 12 + d * 8, 12 + d * 6, 26 + d * 10, 0.96);
  }
}
// Pines on the ridge.
for (let i = 0; i < 16; i++) {
  const tx = 10 + rand() * (W - 20);
  const baseY = 712 + Math.sin(tx * 0.008) * 14 + Math.sin(tx * 0.021 + 1.7) * 7;
  const th = 12 + rand() * 12;
  const tw = 12 + rand() * 7;
  for (let yy = 0; yy < th; yy++) {
    const half = (tw * (1 - yy / th)) / 2 + 0.5;
    for (let xx = -half; xx <= half; xx++) {
      blendPx(Math.round(tx + xx), Math.round(baseY - th + yy), 8, 12, 24, 0.97);
    }
  }
}

// ---------------------------------------------------------------- vignette
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const dx = (x - W / 2) / (W / 2);
    const dy = (y - H / 2) / (H / 2);
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 0.85) {
      const k = Math.min(0.22, (d - 0.85) * 0.8);
      blendPx(x, y, 8, 8, 22, k);
    }
  }
}

// ---------------------------------------------------------------- PNG encode
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type RGB
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 3)] = 0; // filter: none
  Buffer.from(px.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

// The sealed gate accepts a whole PNG of at most 1 MiB (1,048,576
// bytes) and 1024 by 1024 pixels. Fail loudly rather than shipping
// an invalid entry.
if (png.length > 1048576) {
  console.error(`entry.png is ${png.length} bytes, over the 1 MiB gate`);
  process.exit(1);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

mkdirSync(outDir, { recursive: true });
chmodSync(outDir, 0o755);
const entryPath = join(outDir, "entry.png");
writeFileSync(entryPath, png);
// The grader reads outputs as a different user than the one running
// this program, so force world-readable even under a strict umask.
chmodSync(entryPath, 0o644);

console.log(`entry.png: ${W}x${H}, ${png.length} bytes`);
