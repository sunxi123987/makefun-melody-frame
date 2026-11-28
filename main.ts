// Melody in Frame — SYMPHONY Prelude "Your Melody" section renderer.
// Writes one 1024x1024 PNG to /output/entry.png (or argv[2] / $OUTPUT).
// Zero dependencies: own PNG encoder (node:zlib), own rasterizer, own 5x7 font.
// Fully deterministic: no clock, no randomness, no network — the grading
// sandbox has no network, so the melody and the Melody No. are baked in.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// ---------------------------------------------------------------- PNG out
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePNG(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ canvas
type RGB = [number, number, number];

class Canvas {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      this.px[i * 3] = bg[0];
      this.px[i * 3 + 1] = bg[1];
      this.px[i * 3 + 2] = bg[2];
    }
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }
  fillRect(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    for (let y = Math.max(0, y0); y < Math.min(this.h, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(this.w, x1); x++) this.set(x, y, c);
  }
  // Thick line: walk the segment, stamp a filled disc at each step.
  line(x0: number, y0: number, x1: number, y1: number, t: number, c: RGB): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    const r = t / 2;
    for (let i = 0; i <= steps; i++) {
      const x = x0 + (dx * i) / steps;
      const y = y0 + (dy * i) / steps;
      this.ellipse(Math.round(x), Math.round(y), Math.ceil(r), Math.ceil(r), c);
    }
  }
  hline(x0: number, x1: number, y: number, t: number, c: RGB): void {
    this.fillRect(x0, y - Math.floor(t / 2), x1, y + Math.ceil(t / 2), c);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
    for (let y = -ry; y <= ry; y++) {
      const span = Math.floor((rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry)))) || 0);
      for (let x = -span; x <= span; x++) this.set(cx + x, cy + y, c);
    }
  }
  // Ellipse outline: ring between outer and inner ellipse.
  ellipseRing(cx: number, cy: number, rx: number, ry: number, t: number, c: RGB): void {
    for (let y = -ry - t; y <= ry + t; y++) {
      for (let x = -rx - t; x <= rx + t; x++) {
        const o = (x * x) / (rx * rx) + (y * y) / (ry * ry);
        const i = (x * x) / (Math.max(1, rx - t) ** 2) + (y * y) / (Math.max(1, ry - t) ** 2);
        if (o <= 1 && i > 1) this.set(cx + x, cy + y, c);
      }
    }
  }
  roundRect(x0: number, y0: number, x1: number, y1: number, r: number, c: RGB): void {
    this.fillRect(x0 + r, y0, x1 - r, y1, c);
    this.fillRect(x0, y0 + r, x1, y1 - r, c);
    this.ellipse(x0 + r, y0 + r, r, r, c);
    this.ellipse(x1 - r, y0 + r, r, r, c);
    this.ellipse(x0 + r, y1 - r, r, r, c);
    this.ellipse(x1 - r, y1 - r, r, r, c);
  }
  // Rounded-rect outline: straight edges + corner rings.
  roundRectRing(x0: number, y0: number, x1: number, y1: number, r: number, t: number, c: RGB): void {
    this.fillRect(x0 + r, y0, x1 - r, y0 + t, c);
    this.fillRect(x0 + r, y1 - t, x1 - r, y1, c);
    this.fillRect(x0, y0 + r, x0 + t, y1 - r, c);
    this.fillRect(x1 - t, y0 + r, x1, y1 - r, c);
    // Corner arcs: each corner gets its own quadrant, given explicitly
    // (comparing the centre against the middle fails when the rect is
    // exactly 2r tall, as a pill is, and both corners share one centre line).
    const corners: [number, number, number, number][] = [
      [x0 + r, y0 + r, -1, -1],
      [x1 - r, y0 + r, 1, -1],
      [x0 + r, y1 - r, -1, 1],
      [x1 - r, y1 - r, 1, 1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      for (let y = -r - t; y <= r + t; y++) {
        for (let x = -r - t; x <= r + t; x++) {
          const d = Math.sqrt(x * x + y * y);
          const inward = (sx < 0 ? x <= 0 : x >= 0) && (sy < 0 ? y <= 0 : y >= 0);
          if (d <= r + t / 2 && d >= r - t / 2 && inward) this.set(cx + x, cy + y, c);
        }
      }
    }
  }
}

// ------------------------------------------------------------- 5x7 bitmap font
// Classic 5-column font, one byte per column, bit 0 = top row. Uppercase,
// digits and the punctuation this entry uses. Text is rendered uppercased.
const FONT: Record<string, number[]> = {
  " ": [0x00, 0x00, 0x00, 0x00, 0x00],
  "!": [0x00, 0x00, 0x5f, 0x00, 0x00],
  "#": [0x14, 0x7f, 0x14, 0x7f, 0x14],
  "(": [0x00, 0x1c, 0x22, 0x41, 0x00],
  ")": [0x00, 0x41, 0x22, 0x1c, 0x00],
  "+": [0x08, 0x08, 0x3e, 0x08, 0x08],
  ",": [0x00, 0x50, 0x30, 0x00, 0x00],
  "-": [0x08, 0x08, 0x08, 0x08, 0x08],
  ".": [0x00, 0x60, 0x60, 0x00, 0x00],
  "/": [0x20, 0x10, 0x08, 0x04, 0x02],
  "0": [0x3e, 0x51, 0x49, 0x45, 0x3e],
  "1": [0x00, 0x42, 0x7f, 0x40, 0x00],
  "2": [0x42, 0x61, 0x51, 0x49, 0x46],
  "3": [0x21, 0x41, 0x45, 0x4b, 0x31],
  "4": [0x18, 0x14, 0x12, 0x7f, 0x10],
  "5": [0x27, 0x45, 0x45, 0x45, 0x39],
  "6": [0x3c, 0x4a, 0x49, 0x49, 0x30],
  "7": [0x01, 0x71, 0x09, 0x05, 0x03],
  "8": [0x36, 0x49, 0x49, 0x49, 0x36],
  "9": [0x06, 0x49, 0x49, 0x29, 0x1e],
  ":": [0x00, 0x36, 0x36, 0x00, 0x00],
  "=": [0x14, 0x14, 0x14, 0x14, 0x14],
  A: [0x7e, 0x11, 0x11, 0x11, 0x7e],
  B: [0x7f, 0x49, 0x49, 0x49, 0x36],
  C: [0x3e, 0x41, 0x41, 0x41, 0x22],
  D: [0x7f, 0x41, 0x41, 0x22, 0x1c],
  E: [0x7f, 0x49, 0x49, 0x49, 0x41],
  F: [0x7f, 0x09, 0x09, 0x09, 0x01],
  G: [0x3e, 0x41, 0x49, 0x49, 0x7a],
  H: [0x7f, 0x08, 0x08, 0x08, 0x7f],
  I: [0x00, 0x41, 0x7f, 0x41, 0x00],
  J: [0x20, 0x40, 0x41, 0x3f, 0x01],
  K: [0x7f, 0x08, 0x14, 0x22, 0x41],
  L: [0x7f, 0x40, 0x40, 0x40, 0x40],
  M: [0x7f, 0x02, 0x0c, 0x02, 0x7f],
  N: [0x7f, 0x04, 0x08, 0x10, 0x7f],
  O: [0x3e, 0x41, 0x41, 0x41, 0x3e],
  P: [0x7f, 0x09, 0x09, 0x09, 0x06],
  Q: [0x3e, 0x41, 0x51, 0x21, 0x5e],
  R: [0x7f, 0x09, 0x19, 0x29, 0x46],
  S: [0x46, 0x49, 0x49, 0x49, 0x31],
  T: [0x01, 0x01, 0x7f, 0x01, 0x01],
  U: [0x3f, 0x40, 0x40, 0x40, 0x3f],
  V: [0x1f, 0x20, 0x40, 0x20, 0x1f],
  W: [0x3f, 0x40, 0x38, 0x40, 0x3f],
  X: [0x63, 0x14, 0x08, 0x14, 0x63],
  Y: [0x07, 0x08, 0x70, 0x08, 0x07],
  Z: [0x61, 0x51, 0x49, 0x45, 0x43],
};

function textWidth(s: string, scale: number): number {
  const t = s.toUpperCase();
  return t.length * 6 * scale - scale; // 5px glyph + 1px gap, per char
}

function drawText(cv: Canvas, s: string, x: number, y: number, scale: number, c: RGB): void {
  const t = s.toUpperCase();
  let cx = x;
  for (const ch of t) {
    const cols = FONT[ch] ?? FONT[" "]!;
    for (let col = 0; col < 5; col++) {
      const bits = cols[col]!;
      for (let row = 0; row < 7; row++) {
        if ((bits >> row) & 1) {
          cv.fillRect(cx + col * scale, y + row * scale, cx + (col + 1) * scale, y + (row + 1) * scale, c);
        }
      }
    }
    cx += 6 * scale;
  }
}

function drawTextCentered(cv: Canvas, s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(cv, s, cx - Math.floor(textWidth(s, scale) / 2), y, scale, c);
}

// ------------------------------------------------------------------ the image
const NAVY: RGB = [15, 28, 46];
const IVORY: RGB = [248, 244, 236];
const INK: RGB = [18, 34, 56];
const GOLD: RGB = [176, 138, 46];
const SLATE: RGB = [96, 108, 124];
const PILL: RGB = [255, 253, 246];

// The melody: eight notes in C major, an arc up and back down.
// Steps count from the bottom staff line (E4 = 0); one step = half a line gap.
const MELODY: { name: string; step: number }[] = [
  { name: "C", step: 5 },
  { name: "E", step: 7 },
  { name: "G", step: 9 },
  { name: "A", step: 10 },
  { name: "G", step: 9 },
  { name: "E", step: 7 },
  { name: "D", step: 6 },
  { name: "C", step: 5 },
];
const MELODY_NO = "0847";

function drawMelody(): Canvas {
  const W = 1024;
  const H = 1024;
  const cv = new Canvas(W, H, NAVY);

  // Card.
  cv.roundRect(72, 64, 952, 960, 28, IVORY);
  cv.roundRectRing(72, 64, 952, 960, 28, 3, GOLD);
  cv.roundRectRing(90, 82, 934, 942, 20, 2, INK);

  // Header + rule.
  drawTextCentered(cv, "SYMPHONY - PRELUDE", 512, 108, 4, GOLD);
  cv.hline(180, 844, 158, 3, GOLD);

  // Title + subtitle.
  drawTextCentered(cv, "YOUR MELODY", 512, 192, 11, INK);
  drawTextCentered(cv, "EIGHT-NOTE PRELUDE MELODY", 512, 292, 3, SLATE);

  // Melody No. badge (the Prelude Pass number) + its label.
  cv.roundRect(250, 336, 774, 408, 36, PILL);
  cv.roundRectRing(250, 336, 774, 408, 36, 3, GOLD);
  drawTextCentered(cv, `MELODY NO. ${MELODY_NO}`, 512, 354, 5, INK);
  drawTextCentered(cv, "YOUR PRELUDE PASS NUMBER", 512, 430, 3, SLATE);

  // Staff: five lines, 4/4 at the start, barlines at both ends.
  const staffTop = 520;
  const gap = 22;
  const staffX0 = 168;
  const staffX1 = 856;
  for (let i = 0; i < 5; i++) cv.hline(staffX0, staffX1, staffTop + i * gap, 3, INK);
  cv.fillRect(staffX0, staffTop, staffX0 + 4, staffTop + 4 * gap, INK);
  cv.fillRect(staffX1 - 4, staffTop, staffX1, staffTop + 4 * gap, INK);
  cv.fillRect(staffX1 - 12, staffTop, staffX1 - 9, staffTop + 4 * gap, INK);
  // Time signature 4/4.
  drawTextCentered(cv, "4", 200, staffTop + 6, 4, INK);
  drawTextCentered(cv, "4", 200, staffTop + 48, 4, INK);

  // The eight notes.
  const stepPx = gap / 2;
  const bottomLine = staffTop + 4 * gap;
  const xs = [290, 363, 436, 509, 582, 655, 728, 800];
  MELODY.forEach((note, i) => {
    const x = xs[i]!;
    const y = bottomLine - note.step * stepPx;
    // Ledger line for the one note above the staff (A5).
    if (note.step === 10) cv.hline(x - 22, x + 22, y, 3, INK);
    // Filled head + stem down (all notes sit above the middle line).
    cv.ellipse(x, y, 15, 10, INK);
    cv.fillRect(x - 17, y, x - 13, y + 66, INK);
    // Note name under the staff, one per note.
    drawTextCentered(cv, note.name, x, 648, 4, INK);
  });

  // Annotation row + divider + footer.
  drawTextCentered(cv, "KEY C MAJOR - 4/4 - TEMPO 96 BPM", 512, 716, 3, SLATE);
  cv.hline(220, 804, 820, 2, GOLD);
  drawTextCentered(cv, "SYMPHONY-OPUS.PAGES.DEV", 512, 864, 2, SLATE);

  return cv;
}

// ------------------------------------------------------------------------ main
function main(): void {
  const out = process.argv[2] ?? process.env.OUTPUT ?? "/output/entry.png";
  const cv = drawMelody();
  const png = encodePNG(cv.w, cv.h, cv.px);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, png);
  console.log(`wrote ${out} (${cv.w}x${cv.h}, ${png.length} bytes)`);
}

main();
