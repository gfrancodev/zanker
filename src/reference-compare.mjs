import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {resolveOptionalDependency, resolveWithin, toSafeSlug, writeJsonFile, dependencySearchRoots} from './common.mjs';
import {decodePng, encodePng} from './png.mjs';

/**
 * Measures how far a render is from a visual reference, pixel by pixel.
 *
 * This is the loop that turns "looks close" into a number: the cloning skill
 * renders, compares, fixes the worst regions, and compares again. PNG needs no
 * dependency; JPEG, WebP and AVIF go through the project's own sharp when it has one.
 *
 * Execution flow:
 *   1. `loadImage`          decodes either file to RGBA
 *   2. `measureDifference`  per-pixel perceptual distance over the overlap
 *   3. `rankRegions`        the grid cells that differ most
 *   4. `renderDiffImage`    faded reference with mismatches in red
 *   5. `compareImages`      public API, writes report and diff
 */

/** Default perceptual distance (0..1) above which two pixels count as different. */
const DEFAULT_THRESHOLD = 0.1;

/** Columns of the region grid; cells are square, so rows follow the height. */
const GRID_COLUMNS = 8;

/** How many of the worst regions the report lists. */
const REPORTED_REGIONS = 12;

/**
 * @param {string} filePath Absolute path of the image.
 * @param {string} project Project whose sharp may decode non-PNG files.
 * @returns {Promise<{width: number, height: number, data: Buffer}>}
 */
async function loadImage(filePath, project) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.subarray(1, 4).toString('latin1') === 'PNG') return decodePng(buffer);
  const sharpEntry = resolveOptionalDependency('sharp', dependencySearchRoots(project));
  if (!sharpEntry) throw new Error(`${path.basename(filePath)} is not a PNG. Convert it to PNG, or install sharp in the project to compare JPEG, WebP or AVIF.`);
  const sharp = createRequire(import.meta.url)(sharpEntry);
  const {data, info} = await sharp(buffer).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  return {width: info.width, height: info.height, data};
}

/** Composites a pixel over white, so transparent areas compare as the page shows them. */
function channelOverWhite(value, alpha) {
  return value * (alpha / 255) + 255 * (1 - alpha / 255);
}

function pixelDistance(first, second, offset) {
  const firstAlpha = first[offset + 3];
  const secondAlpha = second[offset + 3];
  const red = channelOverWhite(first[offset], firstAlpha) - channelOverWhite(second[offset], secondAlpha);
  const green = channelOverWhite(first[offset + 1], firstAlpha) - channelOverWhite(second[offset + 1], secondAlpha);
  const blue = channelOverWhite(first[offset + 2], firstAlpha) - channelOverWhite(second[offset + 2], secondAlpha);
  return Math.sqrt(0.299 * red * red + 0.587 * green * green + 0.114 * blue * blue) / 255;
}

/** Copies the overlapping top-left region of an image into a buffer of the given width. */
function cropTo(image, width, height) {
  if (image.width === width && image.height === height) return image.data;
  const out = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) image.data.copy(out, row * width * 4, row * image.width * 4, row * image.width * 4 + width * 4);
  return out;
}

/**
 * @returns {{mask: Uint8Array, mismatched: number, width: number, height: number, reference: Buffer}}
 */
function measureDifference(referenceImage, candidateImage, threshold) {
  const width = Math.min(referenceImage.width, candidateImage.width);
  const height = Math.min(referenceImage.height, candidateImage.height);
  const reference = cropTo(referenceImage, width, height);
  const candidate = cropTo(candidateImage, width, height);
  const mask = new Uint8Array(width * height);
  let mismatched = 0;
  for (let pixel = 0; pixel < width * height; pixel++) {
    if (pixelDistance(reference, candidate, pixel * 4) <= threshold) continue;
    mask[pixel] = 1;
    mismatched++;
  }
  return {mask, mismatched, width, height, reference};
}

/** Splits the overlap into square cells and returns the ones that differ most. */
function rankRegions({mask, width, height}) {
  const cellSize = Math.max(16, Math.ceil(width / GRID_COLUMNS));
  const cells = [];
  for (let top = 0; top < height; top += cellSize) {
    for (let left = 0; left < width; left += cellSize) {
      const right = Math.min(width, left + cellSize);
      const bottom = Math.min(height, top + cellSize);
      let count = 0;
      for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) count += mask[row * width + column];
      const area = (right - left) * (bottom - top);
      if (count > 0) cells.push({x: left, y: top, width: right - left, height: bottom - top, mismatchRatio: Number((count / area).toFixed(4))});
    }
  }
  return cells.sort((first, second) => second.mismatchRatio - first.mismatchRatio).slice(0, REPORTED_REGIONS);
}

/** A faded grayscale reference with every mismatched pixel painted red. */
function renderDiffImage({mask, width, height, reference}) {
  const data = Buffer.alloc(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const offset = pixel * 4;
    const gray = 0.299 * reference[offset] + 0.587 * reference[offset + 1] + 0.114 * reference[offset + 2];
    const faded = Math.round(255 - (255 - gray) * 0.25);
    data[offset] = mask[pixel] ? 230 : faded;
    data[offset + 1] = mask[pixel] ? 30 : faded;
    data[offset + 2] = mask[pixel] ? 60 : faded;
    data[offset + 3] = 255;
  }
  return encodePng({width, height, data});
}

function resolveInputPath(project, value, label) {
  if (!value) throw new Error(`--${label} required`);
  const resolved = path.resolve(project, String(value));
  if (!fs.existsSync(resolved)) throw new Error(`${label} image not found: ${value}`);
  return resolved;
}

function parseThreshold(value) {
  if (value === undefined || value === true) return DEFAULT_THRESHOLD;
  const threshold = Number(value);
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) throw new Error('--threshold must be between 0 and 1');
  return threshold;
}

/**
 * Compares a reference image with a candidate render.
 *
 * @param {object} options
 * @param {string} options.project Absolute path of the project; the report is written inside it.
 * @param {string} options.reference Reference image path (absolute, or relative to the project).
 * @param {string} options.candidate Candidate render path.
 * @param {number|string} [options.threshold] Perceptual distance per pixel, 0..1.
 * @param {string} [options.name] Folder name under `.zanker/comparisons/`.
 * @returns {Promise<object>} The report also written to `report.json`.
 */
export async function compareImages({project, reference, candidate, threshold, name}) {
  const referencePath = resolveInputPath(project, reference, 'reference');
  const candidatePath = resolveInputPath(project, candidate, 'candidate');
  const pixelThreshold = parseThreshold(threshold);
  const referenceImage = await loadImage(referencePath, project);
  const candidateImage = await loadImage(candidatePath, project);
  const difference = measureDifference(referenceImage, candidateImage, pixelThreshold);
  const outputDirectory = resolveWithin(project, path.join('.zanker', 'comparisons', toSafeSlug(name || `${Date.now()}`)));
  fs.mkdirSync(outputDirectory, {recursive: true});
  fs.writeFileSync(path.join(outputDirectory, 'diff.png'), renderDiffImage(difference));
  const overlapPixels = difference.width * difference.height;
  const mismatchRatio = overlapPixels ? difference.mismatched / overlapPixels : 1;
  const report = {
    reference: referencePath,
    candidate: candidatePath,
    referenceSize: {width: referenceImage.width, height: referenceImage.height},
    candidateSize: {width: candidateImage.width, height: candidateImage.height},
    sizeDelta: {width: candidateImage.width - referenceImage.width, height: candidateImage.height - referenceImage.height},
    overlap: {width: difference.width, height: difference.height},
    threshold: pixelThreshold,
    mismatchedPixels: difference.mismatched,
    mismatchRatio: Number(mismatchRatio.toFixed(5)),
    similarity: Number((1 - mismatchRatio).toFixed(5)),
    worstRegions: rankRegions(difference),
    diff: path.join(outputDirectory, 'diff.png'),
    note: 'Pixels outside the overlap are not compared; a size delta is itself a layout difference to fix first.',
  };
  writeJsonFile(path.join(outputDirectory, 'report.json'), report);
  return report;
}
