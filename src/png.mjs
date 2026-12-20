import zlib from 'node:zlib';

/**
 * Minimal PNG codec, so comparing a reference screenshot with a render needs no
 * dependency. Decodes non-interlaced PNGs of every color type at the bit depths
 * screenshots and optimized exports use, and encodes 8-bit RGBA.
 *
 * Execution flow, in the order this file defines it:
 *   1. `readChunks`       splits the file into its chunks
 *   2. `unfilterScanlines` reverses the per-row PNG filters
 *   3. `toRgba`           expands any supported color type to RGBA
 *   4. `decodePng` / `encodePng` public API
 */

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Channels per pixel for each PNG color type. */
const CHANNELS_BY_COLOR_TYPE = Object.freeze({0: 1, 2: 3, 3: 1, 4: 2, 6: 4});

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/**
 * @param {Buffer} buffer Whole PNG file.
 * @returns {{header: object, palette: Buffer|null, transparency: Buffer|null, data: Buffer}}
 */
function readChunks(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG file');
  const dataParts = [];
  const result = {header: null, palette: null, transparency: null, data: null};
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') result.header = {
      width: body.readUInt32BE(0), height: body.readUInt32BE(4), bitDepth: body[8], colorType: body[9], interlace: body[12],
    };
    if (type === 'PLTE') result.palette = body;
    if (type === 'tRNS') result.transparency = body;
    if (type === 'IDAT') dataParts.push(body);
    if (type === 'IEND') break;
  }
  if (!result.header) throw new Error('PNG has no IHDR chunk');
  if (result.header.interlace !== 0) throw new Error('Interlaced PNG is not supported; re-export it non-interlaced');
  if (!(result.header.colorType in CHANNELS_BY_COLOR_TYPE)) throw new Error(`Unsupported PNG color type ${result.header.colorType}`);
  result.data = zlib.inflateSync(Buffer.concat(dataParts));
  return result;
}

function paethPredictor(left, above, upperLeft) {
  const estimate = left + above - upperLeft;
  const distanceLeft = Math.abs(estimate - left);
  const distanceAbove = Math.abs(estimate - above);
  const distanceUpperLeft = Math.abs(estimate - upperLeft);
  if (distanceLeft <= distanceAbove && distanceLeft <= distanceUpperLeft) return left;
  if (distanceAbove <= distanceUpperLeft) return above;
  return upperLeft;
}

/** One reconstruction per PNG filter type, indexed by the filter byte. */
const FILTER_RECONSTRUCTORS = Object.freeze([
  (raw) => raw,
  (raw, left) => raw + left,
  (raw, left, above) => raw + above,
  (raw, left, above) => raw + ((left + above) >> 1),
  (raw, left, above, upperLeft) => raw + paethPredictor(left, above, upperLeft),
]);

/**
 * @returns {{rows: Buffer, rowBytes: number}} Unfiltered scanlines, packed.
 */
function unfilterScanlines(data, header) {
  const channels = CHANNELS_BY_COLOR_TYPE[header.colorType];
  const bitsPerPixel = channels * header.bitDepth;
  const bytesPerPixel = Math.max(1, bitsPerPixel >> 3);
  const rowBytes = Math.ceil((header.width * bitsPerPixel) / 8);
  const rows = Buffer.alloc(rowBytes * header.height);
  for (let row = 0; row < header.height; row++) {
    const filter = data[row * (rowBytes + 1)];
    const reconstruct = FILTER_RECONSTRUCTORS[filter];
    if (!reconstruct) throw new Error(`Invalid PNG filter ${filter}`);
    const source = row * (rowBytes + 1) + 1;
    const target = row * rowBytes;
    for (let column = 0; column < rowBytes; column++) {
      const left = column >= bytesPerPixel ? rows[target + column - bytesPerPixel] : 0;
      const above = row > 0 ? rows[target - rowBytes + column] : 0;
      const upperLeft = row > 0 && column >= bytesPerPixel ? rows[target - rowBytes + column - bytesPerPixel] : 0;
      rows[target + column] = reconstruct(data[source + column], left, above, upperLeft) & 0xff;
    }
  }
  return {rows, rowBytes};
}

/** Reads sample `index` of a row, at any bit depth, scaled to 0..255. */
function readSample(rows, rowStart, index, bitDepth) {
  if (bitDepth === 8) return rows[rowStart + index];
  if (bitDepth === 16) return rows[rowStart + index * 2];
  const perByte = 8 / bitDepth;
  const byte = rows[rowStart + Math.floor(index / perByte)];
  const shift = 8 - bitDepth * ((index % perByte) + 1);
  const value = (byte >> shift) & ((1 << bitDepth) - 1);
  return Math.round((value * 255) / ((1 << bitDepth) - 1));
}

/** Reads a palette index, which is never scaled. */
function readPaletteIndex(rows, rowStart, index, bitDepth) {
  if (bitDepth === 8) return rows[rowStart + index];
  const perByte = 8 / bitDepth;
  const byte = rows[rowStart + Math.floor(index / perByte)];
  const shift = 8 - bitDepth * ((index % perByte) + 1);
  return (byte >> shift) & ((1 << bitDepth) - 1);
}

/** One pixel writer per color type: fills RGBA at `target` from the row. */
const PIXEL_WRITERS = Object.freeze({
  0: (context, rowStart, column, target) => {
    const gray = readSample(context.rows, rowStart, column, context.bitDepth);
    context.out.fill(gray, target, target + 3);
    context.out[target + 3] = 255;
  },
  2: (context, rowStart, column, target) => {
    for (let channel = 0; channel < 3; channel++) context.out[target + channel] = readSample(context.rows, rowStart, column * 3 + channel, context.bitDepth);
    context.out[target + 3] = 255;
  },
  3: (context, rowStart, column, target) => {
    const paletteIndex = readPaletteIndex(context.rows, rowStart, column, context.bitDepth);
    context.palette.copy(context.out, target, paletteIndex * 3, paletteIndex * 3 + 3);
    context.out[target + 3] = context.transparency && paletteIndex < context.transparency.length ? context.transparency[paletteIndex] : 255;
  },
  4: (context, rowStart, column, target) => {
    const gray = readSample(context.rows, rowStart, column * 2, context.bitDepth);
    context.out.fill(gray, target, target + 3);
    context.out[target + 3] = readSample(context.rows, rowStart, column * 2 + 1, context.bitDepth);
  },
  6: (context, rowStart, column, target) => {
    for (let channel = 0; channel < 4; channel++) context.out[target + channel] = readSample(context.rows, rowStart, column * 4 + channel, context.bitDepth);
  },
});

function toRgba({rows, rowBytes}, header, palette, transparency) {
  if (header.colorType === 3 && !palette) throw new Error('Palette PNG has no PLTE chunk');
  const out = Buffer.alloc(header.width * header.height * 4);
  const context = {rows, out, palette, transparency, bitDepth: header.bitDepth};
  const writePixel = PIXEL_WRITERS[header.colorType];
  for (let row = 0; row < header.height; row++) {
    for (let column = 0; column < header.width; column++) writePixel(context, row * rowBytes, column, (row * header.width + column) * 4);
  }
  return out;
}

/**
 * @param {Buffer} buffer A PNG file.
 * @returns {{width: number, height: number, data: Buffer}} RGBA pixels, row major.
 */
export function decodePng(buffer) {
  const chunks = readChunks(buffer);
  const scanlines = unfilterScanlines(chunks.data, chunks.header);
  const data = toRgba(scanlines, chunks.header, chunks.palette, chunks.transparency);
  return {width: chunks.header.width, height: chunks.header.height, data};
}

function buildChunk(type, body) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typeAndBody = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndBody));
  return Buffer.concat([length, typeAndBody, checksum]);
}

/**
 * @param {{width: number, height: number, data: Buffer}} image RGBA pixels.
 * @returns {Buffer} An 8-bit RGBA PNG file.
 */
export function encodePng({width, height, data}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let row = 0; row < height; row++) data.copy(raw, row * (width * 4 + 1) + 1, row * width * 4, (row + 1) * width * 4);
  return Buffer.concat([
    PNG_SIGNATURE,
    buildChunk('IHDR', header),
    buildChunk('IDAT', zlib.deflateSync(raw)),
    buildChunk('IEND', Buffer.alloc(0)),
  ]);
}
