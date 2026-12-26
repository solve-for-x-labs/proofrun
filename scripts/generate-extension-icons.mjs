#!/usr/bin/env node
/**
 * Pure-Node zero-dependency Chrome Extension PNG icon generator (16x16, 48x48, 128x128).
 * Uses 4x4 supersampled SDF rendering + encodePngRgba from bin/png-pixel.mjs.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodePngRgba } from "../bin/png-pixel.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = resolve(__dirname, "..", "extension", "icons");

function clamp(v, min, max) {
  return v < min ? min : (v > max ? max : v);
}

function sdRoundedRect(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - hx + r;
  const dy = Math.abs(py - cy) - hy + r;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function blendOver(dst, src) {
  const sa = src[3];
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA
  ];
}

function sampleIconPixel(u, v) {
  // Normalized coordinates in [0, 1] x [0, 1]
  // Background squircle badge: deep slate-navy gradient (#0f172a -> #1e293b) with subtle emerald rim
  const dBg = sdRoundedRect(u, v, 0.5, 0.5, 0.45, 0.45, 0.22);
  let col = [0, 0, 0, 0];

  if (dBg <= 0) {
    const t = clamp(u * 0.45 + v * 0.55, 0, 1);
    const r = 15 + (24 - 15) * t;
    const g = 23 + (39 - 23) * t;
    const b = 42 + (68 - 42) * t;
    col = [r, g, b, 1];

    // Inner luminous emerald-teal accent ring near perimeter
    if (dBg > -0.055) {
      col = blendOver(col, [16, 185, 129, 0.52]);
    }
  }

  // Crisp inner verification ring (emerald #10b981)
  const distCenter = Math.hypot(u - 0.5, v - 0.5);
  const ringDist = Math.abs(distCenter - 0.305) - 0.042;
  if (ringDist <= 0) {
    // Smooth gradient from #10b981 to #34d399
    const rt = clamp((1 - v) * 0.7 + u * 0.3, 0, 1);
    col = blendOver(col, [16 + 36 * rt, 185 + 26 * rt, 129 + 24 * rt, 1]);
  }

  // Crisp white checkmark inside the ring
  const stroke = 0.052;
  const seg1 = sdSegment(u, v, 0.355, 0.515, 0.46, 0.62) - stroke;
  const seg2 = sdSegment(u, v, 0.46, 0.62, 0.665, 0.395) - stroke;
  if (Math.min(seg1, seg2) <= 0) {
    col = blendOver(col, [255, 255, 255, 1]);
  }

  return col;
}

export function renderProofRunIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 4; // 4x4 supersampling for crisp anti-aliased edges
  const inv = 1 / (ss * ss);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [r, g, b, a] = sampleIconPixel(u, v);
          rSum += r * a;
          gSum += g * a;
          bSum += b * a;
          aSum += a;
        }
      }
      const alpha = aSum * inv;
      const offset = (y * size + x) * 4;
      if (alpha > 0.001) {
        rgba[offset] = clamp(Math.round(rSum / aSum), 0, 255);
        rgba[offset + 1] = clamp(Math.round(gSum / aSum), 0, 255);
        rgba[offset + 2] = clamp(Math.round(bSum / aSum), 0, 255);
        rgba[offset + 3] = clamp(Math.round(alpha * 255), 0, 255);
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

export async function generateExtensionIcons(outDir = ICONS_DIR) {
  await mkdir(outDir, { recursive: true });
  const sizes = [16, 48, 128];
  const outputs = [];
  for (const size of sizes) {
    const png = renderProofRunIconPng(size);
    const outPath = resolve(outDir, `icon-${size}.png`);
    await writeFile(outPath, png);
    outputs.push({ size, path: outPath, bytes: png.length });
  }
  return outputs;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = await generateExtensionIcons();
  for (const item of results) {
    process.stdout.write(`Generated ${item.path} (${item.size}x${item.size}, ${item.bytes} bytes)\n`);
  }
}
