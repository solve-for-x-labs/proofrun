import { deflateSync, inflateSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const COLOR_NAMES = { 0: "grayscale", 2: "rgb", 3: "indexed", 4: "grayscale-alpha", 6: "rgba" };
const MAX_PIXELS = 40_000_000;

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function encodePngRgba(width, height, rgba, { filterType = 0 } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("PNG width and height must be positive integers");
  }
  if (rgba.length !== width * height * 4) {
    throw new Error(`Expected ${width * height * 4} RGBA bytes, received ${rgba.length}`);
  }
  if (![0, 1, 2, 3, 4].includes(filterType)) {
    throw new Error(`Unsupported PNG filter type: ${filterType}`);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = filterType;
    const srcRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const cur = rgba[srcRow + x];
      const left = x >= 4 ? rgba[srcRow + x - 4] : 0;
      const up = y > 0 ? rgba[prevRow + x] : 0;
      const upLeft = (y > 0 && x >= 4) ? rgba[prevRow + x - 4] : 0;
      let filtered = cur;
      if (filterType === 1) filtered = (cur - left) & 0xff;
      else if (filterType === 2) filtered = (cur - up) & 0xff;
      else if (filterType === 3) filtered = (cur - ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) filtered = (cur - paethPredictor(left, up, upLeft)) & 0xff;
      raw[rowStart + 1 + x] = filtered;
    }
  }

  const idat = deflateSync(raw);
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

export function decodePng(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Invalid PNG signature");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = 0;
  let palette = null;
  let transparency = null;
  const idats = [];

  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) throw new Error(`Truncated PNG chunk: ${type}`);
    const data = bytes.subarray(dataStart, dataEnd);
    offset = dataEnd + 4;

    if (type === "IHDR") {
      if (length !== 13) throw new Error("Invalid IHDR chunk length");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      const compression = data[10];
      const filter = data[11];
      interlace = data[12];
      if (width <= 0 || height <= 0 || width * height > MAX_PIXELS) {
        throw new Error(`Unsupported PNG dimensions: ${width}x${height}`);
      }
      if (compression !== 0 || filter !== 0) {
        throw new Error(`Unsupported PNG compression/filter method: ${compression}/${filter}`);
      }
      if (interlace !== 0) {
        throw new Error("Interlaced PNGs are not supported");
      }
      if (bitDepth !== 8) {
        throw new Error(`Unsupported PNG bit depth: ${bitDepth} (8-bit required)`);
      }
      if (!(colorType in COLOR_CHANNELS)) {
        throw new Error(`Unsupported PNG color type: ${colorType}`);
      }
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      transparency = data;
    } else if (type === "IDAT") {
      idats.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  if (!width || !height || idats.length === 0) {
    throw new Error("Incomplete PNG data (missing IHDR or IDAT)");
  }
  if (colorType === 3 && !palette) {
    throw new Error("Indexed PNG is missing PLTE palette chunk");
  }

  const bpp = COLOR_CHANNELS[colorType];
  const stride = width * bpp;
  const inflated = inflateSync(Buffer.concat(idats));
  const expectedLength = (stride + 1) * height;
  if (inflated.length < expectedLength) {
    throw new Error(`Decompressed PNG data too short: ${inflated.length} < ${expectedLength}`);
  }

  const recon = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filterByte = inflated[y * (stride + 1)];
    const srcOffset = y * (stride + 1) + 1;
    const dstOffset = y * stride;
    const prevOffset = (y - 1) * stride;

    for (let x = 0; x < stride; x += 1) {
      const rawByte = inflated[srcOffset + x];
      const left = x >= bpp ? recon[dstOffset + x - bpp] : 0;
      const up = y > 0 ? recon[prevOffset + x] : 0;
      const upLeft = (y > 0 && x >= bpp) ? recon[prevOffset + x - bpp] : 0;

      if (filterByte === 0) recon[dstOffset + x] = rawByte;
      else if (filterByte === 1) recon[dstOffset + x] = (rawByte + left) & 0xff;
      else if (filterByte === 2) recon[dstOffset + x] = (rawByte + up) & 0xff;
      else if (filterByte === 3) recon[dstOffset + x] = (rawByte + ((left + up) >> 1)) & 0xff;
      else if (filterByte === 4) recon[dstOffset + x] = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;
      else throw new Error(`Invalid PNG scanline filter type: ${filterByte}`);
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  const pixelCount = width * height;
  if (colorType === 6) {
    rgba.set(recon);
  } else if (colorType === 2) {
    for (let i = 0; i < pixelCount; i += 1) {
      const s = i * 3;
      const d = i * 4;
      rgba[d] = recon[s];
      rgba[d + 1] = recon[s + 1];
      rgba[d + 2] = recon[s + 2];
      rgba[d + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0; i < pixelCount; i += 1) {
      const g = recon[i];
      const d = i * 4;
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0; i < pixelCount; i += 1) {
      const s = i * 2;
      const g = recon[s];
      const d = i * 4;
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = recon[s + 1];
    }
  } else if (colorType === 3) {
    const entries = Math.floor(palette.length / 3);
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = recon[i];
      if (idx >= entries) throw new Error(`Palette index ${idx} out of range (${entries})`);
      const d = i * 4;
      rgba[d] = palette[idx * 3];
      rgba[d + 1] = palette[idx * 3 + 1];
      rgba[d + 2] = palette[idx * 3 + 2];
      rgba[d + 3] = transparency && idx < transparency.length ? transparency[idx] : 255;
    }
  }

  return {
    width,
    height,
    bitDepth,
    colorType: COLOR_NAMES[colorType],
    rgba
  };
}

export function analyzePngPixels(buffer, options = {}) {
  const {
    blankDominantThreshold = 0.985,
    blankStdDevThreshold = 1.5,
    quantizeShift = 2
  } = options;

  const decoded = decodePng(buffer);
  const { width, height, rgba, colorType } = decoded;
  const totalPixels = width * height;

  // Quantize to 6 bits/channel (shift=2) so tiny anti-aliasing or subpixel noise
  // does not hide an otherwise blank canvas, while preserving real UI contrast.
  const buckets = new Map();
  let lumaSum = 0;
  let lumaSqSum = 0;
  let maxBucketCount = 0;
  let dominantRgba = [0, 0, 0, 255];

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumaSum += luma;
    lumaSqSum += luma * luma;

    const qr = r >> quantizeShift;
    const qg = g >> quantizeShift;
    const qb = b >> quantizeShift;
    const qa = a >> quantizeShift;
    const key = ((qr << 18) | (qg << 12) | (qb << 6) | qa) >>> 0;
    const next = (buckets.get(key) ?? 0) + 1;
    buckets.set(key, next);
    if (next > maxBucketCount) {
      maxBucketCount = next;
      dominantRgba = [r, g, b, a];
    }
  }

  const luminanceMean = lumaSum / totalPixels;
  const variance = Math.max(0, (lumaSqSum / totalPixels) - (luminanceMean * luminanceMean));
  const luminanceStdDev = Math.sqrt(variance);
  const dominantColorRatio = maxBucketCount / totalPixels;
  const isBlank =
    dominantColorRatio >= Math.max(blankDominantThreshold, 0.997) ||
    luminanceStdDev <= blankStdDevThreshold ||
    (dominantColorRatio >= blankDominantThreshold && luminanceStdDev <= 6.0);

  return {
    width,
    height,
    colorType,
    totalPixels,
    uniqueColorBuckets: buckets.size,
    dominantColorRatio: Number(dominantColorRatio.toFixed(6)),
    dominantColorHex: `#${dominantRgba.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("")}`,
    luminanceMean: Number(luminanceMean.toFixed(2)),
    luminanceStdDev: Number(luminanceStdDev.toFixed(2)),
    isBlank,
    verdict: isBlank ? "BLANK_SCREEN" : "NON_BLANK"
  };
}

function finalizeSpatialTelemetry({ minX, minY, maxX, maxY, diffPixels, topDiff, middleDiff, bottomDiff }) {
  if (diffPixels === 0 || maxX < minX || maxY < minY) {
    return {
      diffBounds: null,
      regionSummary: { top: 0, middle: 0, bottom: 0 }
    };
  }
  return {
    diffBounds: {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1
    },
    regionSummary: {
      top: Number((topDiff / diffPixels).toFixed(4)),
      middle: Number((middleDiff / diffPixels).toFixed(4)),
      bottom: Number((bottomDiff / diffPixels).toFixed(4))
    }
  };
}

function computeFullCanvasRegionSummary(height) {
  let topRows = 0;
  let middleRows = 0;
  let bottomRows = 0;
  for (let y = 0; y < height; y += 1) {
    if (y * 3 < height) topRows += 1;
    else if (y * 3 < height * 2) middleRows += 1;
    else bottomRows += 1;
  }
  return {
    top: Number((topRows / height).toFixed(4)),
    middle: Number((middleRows / height).toFixed(4)),
    bottom: Number((bottomRows / height).toFixed(4))
  };
}

export function diffPngBuffers(beforeBuf, afterBuf, options = {}) {
  const {
    channelTolerance = 8,
    maxDiffRatio = 0.01
  } = options;

  const before = decodePng(beforeBuf);
  const after = decodePng(afterBuf);
  const beforeAnalysis = analyzePngPixels(beforeBuf, options);
  const afterAnalysis = analyzePngPixels(afterBuf, options);

  if (before.width !== after.width || before.height !== after.height) {
    const maxWidth = Math.max(before.width, after.width);
    const maxHeight = Math.max(before.height, after.height);
    return {
      sameDimensions: false,
      before: { width: before.width, height: before.height, isBlank: beforeAnalysis.isBlank },
      after: { width: after.width, height: after.height, isBlank: afterAnalysis.isBlank },
      totalPixels: Math.max(before.width * before.height, after.width * after.height),
      diffPixels: Math.max(before.width * before.height, after.width * after.height),
      diffRatio: 1,
      maxChannelDelta: 255,
      diffBounds: { x: 0, y: 0, width: maxWidth, height: maxHeight },
      regionSummary: computeFullCanvasRegionSummary(maxHeight),
      verdict: "DIMENSION_MISMATCH"
    };
  }

  const { width, height } = before;
  const totalPixels = width * height;
  let diffPixels = 0;
  let maxChannelDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let topDiff = 0;
  let middleDiff = 0;
  let bottomDiff = 0;

  let i = 0;
  for (let y = 0; y < height; y += 1) {
    const band = y * 3 < height ? 0 : (y * 3 < height * 2 ? 1 : 2);
    for (let x = 0; x < width; x += 1) {
      const dr = Math.abs(before.rgba[i] - after.rgba[i]);
      const dg = Math.abs(before.rgba[i + 1] - after.rgba[i + 1]);
      const db = Math.abs(before.rgba[i + 2] - after.rgba[i + 2]);
      const da = Math.abs(before.rgba[i + 3] - after.rgba[i + 3]);
      i += 4;
      const delta = Math.max(dr, dg, db, da);
      if (delta > maxChannelDelta) maxChannelDelta = delta;
      if (delta > channelTolerance) {
        diffPixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (band === 0) topDiff += 1;
        else if (band === 1) middleDiff += 1;
        else bottomDiff += 1;
      }
    }
  }

  const diffRatio = diffPixels / totalPixels;
  let verdict = "VISUAL_DIFF_EXCEEDED";
  if (diffPixels === 0) verdict = "IDENTICAL";
  else if (diffRatio <= maxDiffRatio) verdict = "WITHIN_THRESHOLD";

  const { diffBounds, regionSummary } = finalizeSpatialTelemetry({
    minX,
    minY,
    maxX,
    maxY,
    diffPixels,
    topDiff,
    middleDiff,
    bottomDiff
  });

  return {
    sameDimensions: true,
    width,
    height,
    before: { width: before.width, height: before.height, isBlank: beforeAnalysis.isBlank },
    after: { width: after.width, height: after.height, isBlank: afterAnalysis.isBlank },
    totalPixels,
    diffPixels,
    diffRatio: Number(diffRatio.toFixed(6)),
    maxChannelDelta,
    channelTolerance,
    maxDiffRatio,
    diffBounds,
    regionSummary,
    verdict
  };
}

export async function analyzePngFile(filePath, options = {}) {
  const bytes = await readFile(resolve(filePath));
  return { path: resolve(filePath), ...analyzePngPixels(bytes, options) };
}

export async function diffPngFiles(beforePath, afterPath, options = {}) {
  const [beforeBuf, afterBuf] = await Promise.all([
    readFile(resolve(beforePath)),
    readFile(resolve(afterPath))
  ]);
  return {
    beforePath: resolve(beforePath),
    afterPath: resolve(afterPath),
    ...diffPngBuffers(beforeBuf, afterBuf, options)
  };
}

export function renderDiffHeatmapPng(beforeBuf, afterBuf, options = {}) {
  const {
    channelTolerance = 10,
    maxDiffRatio = 0.01
  } = options;

  const before = decodePng(beforeBuf);
  const after = decodePng(afterBuf);
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const sameDimensions = before.width === after.width && before.height === after.height;
  const out = Buffer.alloc(width * height * 4);
  const totalPixels = width * height;
  let diffPixels = 0;
  let maxChannelDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let topDiff = 0;
  let middleDiff = 0;
  let bottomDiff = 0;

  for (let y = 0; y < height; y += 1) {
    const band = y * 3 < height ? 0 : (y * 3 < height * 2 ? 1 : 2);
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      const inB = x < before.width && y < before.height;
      const inA = x < after.width && y < after.height;

      if (!inB || !inA) {
        diffPixels += 1;
        maxChannelDelta = 255;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (band === 0) topDiff += 1;
        else if (band === 1) middleDiff += 1;
        else bottomDiff += 1;
        // Soft amber highlight for added/removed canvas region
        out[dst] = 245;
        out[dst + 1] = 158;
        out[dst + 2] = 11;
        out[dst + 3] = 255;
        continue;
      }

      const bi = (y * before.width + x) * 4;
      const ai = (y * after.width + x) * 4;
      const dr = Math.abs(before.rgba[bi] - after.rgba[ai]);
      const dg = Math.abs(before.rgba[bi + 1] - after.rgba[ai + 1]);
      const db = Math.abs(before.rgba[bi + 2] - after.rgba[ai + 2]);
      const da = Math.abs(before.rgba[bi + 3] - after.rgba[ai + 3]);
      const delta = Math.max(dr, dg, db, da);
      if (delta > maxChannelDelta) maxChannelDelta = delta;

      if (delta > channelTolerance) {
        diffPixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (band === 0) topDiff += 1;
        else if (band === 1) middleDiff += 1;
        else bottomDiff += 1;
        const strength = Math.min(1, 0.45 + (delta / 255) * 0.55);
        out[dst] = Math.round(239 * strength + 255 * (1 - strength));
        out[dst + 1] = Math.round(68 * strength + 228 * (1 - strength));
        out[dst + 2] = Math.round(68 * strength + 230 * (1 - strength));
        out[dst + 3] = 255;
      } else {
        const luma = Math.round(0.299 * after.rgba[ai] + 0.587 * after.rgba[ai + 1] + 0.114 * after.rgba[ai + 2]);
        const soft = Math.round(luma * 0.28 + 255 * 0.72);
        out[dst] = soft;
        out[dst + 1] = soft;
        out[dst + 2] = soft;
        out[dst + 3] = 255;
      }
    }
  }

  const diffRatio = totalPixels > 0 ? diffPixels / totalPixels : 0;
  let verdict = "VISUAL_DIFF_EXCEEDED";
  if (diffPixels === 0 && sameDimensions) verdict = "IDENTICAL";
  else if (diffRatio <= maxDiffRatio && sameDimensions) verdict = "WITHIN_THRESHOLD";

  const { diffBounds, regionSummary } = finalizeSpatialTelemetry({
    minX,
    minY,
    maxX,
    maxY,
    diffPixels,
    topDiff,
    middleDiff,
    bottomDiff
  });

  return {
    pngBuffer: encodePngRgba(width, height, out),
    width,
    height,
    sameDimensions,
    totalPixels,
    diffPixels,
    diffRatio: Number(diffRatio.toFixed(6)),
    diffPercent: Number((diffRatio * 100).toFixed(2)),
    maxChannelDelta,
    diffBounds,
    regionSummary,
    verdict
  };
}
