#!/usr/bin/env node
/**
 * Pure-Node zero-dependency Chrome Web Store .zip packager (`npm run build:extension`).
 * Validates MV3 manifest, real PNG icon dimensions, and strict CSP before writing a standard
 * PKZIP 2.0 archive (DEFLATE + CRC-32) with zero external zip binaries or npm packages.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { decodePng } from "../bin/png-pixel.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DEFAULT_EXT_DIR = join(ROOT, "extension");
const DEFAULT_OUT_DIR = join(ROOT, "dist");

const EXCLUDED_NAMES = new Set([
  ".git",
  "node_modules",
  ".env",
  ".DS_Store",
  "Thumbs.db",
  "CHROMEWEBSTORE.md",
  "README.md",
  "CHANGELOG.md",
  "package.json",
  "package-lock.json",
  "store-assets"
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function shouldExclude(relPosixPath) {
  const parts = relPosixPath.split("/");
  for (const part of parts) {
    if (EXCLUDED_NAMES.has(part)) return true;
    if (part.startsWith(".env")) return true;
  }
  const base = basename(relPosixPath);
  if (/\.map$/i.test(base)) return true;
  if (/\.(?:test|spec)\.[cm]?js$/i.test(base)) return true;
  if (/\.sh$/i.test(base)) return true;
  return false;
}

async function collectFiles(rootDir, currentDir = rootDir, out = []) {
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const abs = join(currentDir, entry.name);
    const rel = relative(rootDir, abs).replaceAll("\\", "/");
    if (shouldExclude(rel)) continue;
    if (entry.isDirectory()) {
      await collectFiles(rootDir, abs, out);
    } else if (entry.isFile()) {
      out.push({ rel, abs });
    }
  }
  return out;
}

/**
 * Assemble a standard PKZIP 2.0 archive buffer using Node's built-in DEFLATE.
 */
export function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Deterministic DOS timestamp: 2026-01-01 00:00:00
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed (2.0)
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export async function buildExtensionZip({
  extensionDir = DEFAULT_EXT_DIR,
  outDir = DEFAULT_OUT_DIR
} = {}) {
  const absExt = resolve(extensionDir);
  const manifestPath = join(absExt, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.manifest_version !== 3) {
    throw new Error("Extension manifest_version must be 3");
  }
  if (!manifest.version || typeof manifest.version !== "string") {
    throw new Error("Extension manifest.json missing version");
  }

  // Verify declared icons exist with exact pixel dimensions
  for (const [sizeStr, relPath] of Object.entries(manifest.icons || {})) {
    const expected = Number(sizeStr);
    const png = decodePng(await readFile(join(absExt, relPath)));
    if (png.width !== expected || png.height !== expected) {
      throw new Error(`Icon ${relPath} is ${png.width}x${png.height}, expected ${expected}x${expected}`);
    }
  }

  const files = await collectFiles(absExt);
  const entries = [];
  for (const f of files) {
    const data = await readFile(f.abs);
    if (f.rel.endsWith(".html")) {
      const html = data.toString("utf8");
      for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
        if (!/\bsrc\s*=/.test(m[1])) {
          throw new Error(`Inline <script> detected in ${f.rel} (violates MV3 CSP)`);
        }
      }
      if (/\bon(?:click|change|input|submit|load|keydown)\s*=/i.test(html)) {
        throw new Error(`Inline event handler detected in ${f.rel} (violates MV3 CSP)`);
      }
    }
    entries.push({ name: f.rel, data });
  }

  const zipBuffer = createZipBuffer(entries);
  await mkdir(resolve(outDir), { recursive: true });
  const filename = `proofrun-extension-v${manifest.version}.zip`;
  const zipPath = join(resolve(outDir), filename);
  await writeFile(zipPath, zipBuffer);

  return {
    zipPath,
    filename,
    version: manifest.version,
    fileCount: entries.length,
    files: entries.map((e) => e.name),
    bytes: zipBuffer.length
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await buildExtensionZip();
  process.stdout.write(`Built ${res.zipPath} (${res.fileCount} files, ${res.bytes} bytes)\n`);
}
