/**
 * Decoding an elevation tile: an 8-bit truecolour PNG whose pixels are
 * numbers, not colours. Read exactly, never through a canvas: the reasons are
 * in frontend analysis/terrain-elevation.ts, which reads Mapbox's tiles with
 * this, and ./tiles.ts reads the open Terrain Tiles with it.
 */

/** zlib-wrapped deflate in, raw bytes out — a PNG's IDAT stream. */
export type Inflate = (data: Uint8Array) => Promise<Uint8Array> | Uint8Array;

/** A decoded tile: raw 8-bit samples, `channels` per pixel, row-major. */
export interface TerrainPixels {
  width: number;
  height: number;
  /** 3 for RGB, 4 for RGBA. Mapbox ships RGBA. */
  channels: number;
  data: Uint8Array;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Decode an 8-bit, non-interlaced truecolour PNG (colour type 2 or 6) to its
 * raw samples.
 *
 * That is the only shape Mapbox's `.pngraw` terrain tiles come in, and the
 * only one worth supporting: anything else throws, which the caller turns into
 * "no elevation here" rather than a wrong one. Deliberately not a general PNG
 * decoder — palettes, 16-bit samples, interlacing and greyscale are all absent
 * because reading a DEM never needs them.
 */
export async function decodeTerrainPng(bytes: Uint8Array, inflate: Inflate): Promise<TerrainPixels> {
  if (bytes.length < 8 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) {
    throw new Error('Not a PNG');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];

  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]
    );
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const depth = body[8];
      const colourType = body[9];
      const interlace = body[12];
      if (depth !== 8 || interlace !== 0 || (colourType !== 2 && colourType !== 6)) {
        throw new Error(`Unsupported PNG: depth ${depth}, colour ${colourType}, interlace ${interlace}`);
      }
      channels = colourType === 2 ? 3 : 4;
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    // 4 length + 4 type + body + 4 CRC. The CRC is not checked: a corrupt
    // tile decodes to implausible elevations, which are rejected downstream.
    offset += 12 + length;
  }
  if (!width || !height || !channels || idat.length === 0) throw new Error('PNG has no image data');

  const joined = new Uint8Array(idat.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of idat) {
    joined.set(part, at);
    at += part.length;
  }
  const raw = await inflate(joined);

  // Undo the per-row filters (PNG spec §9.2). Each row is prefixed with its
  // filter type and predicted from the bytes to its left (a) and above (b).
  //
  // The filter is chosen once per ROW rather than per byte: a `switch` inside
  // the inner loop would re-decide it a million times a tile, and reads as
  // though it could change mid-row.
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error('PNG data is short');
  const out = new Uint8Array(height * stride);
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    if (filter > 4) throw new Error(`Unknown PNG row filter ${filter}`);
    const rowStart = y * stride;
    const prevStart = rowStart - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x];
      if (filter === 0) {
        out[rowStart + x] = value & 0xff;
        continue;
      }
      const a = x >= channels ? out[rowStart + x - channels] : 0;
      const b = y > 0 ? out[prevStart + x] : 0;
      let predicted: number;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else {
        // Paeth: whichever of the three neighbours the linear prediction
        // a + b - c lands nearest to.
        const c = x >= channels && y > 0 ? out[prevStart + x - channels] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[rowStart + x] = (value + predicted) & 0xff;
    }
    src += stride;
  }
  return { width, height, channels, data: out };
}
