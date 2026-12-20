import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {readJsonFile, resolveWithin, toSafeSlug, writeJsonFile, dependencySearchRoots} from './common.mjs';
import {resolveChromium} from './browser.mjs';

/**
 * Records a demo video of a real feature by driving the running app through a
 * scripted flow, then encodes it for sharing.
 *
 * The script is a JSON list of steps, so the same demo can be re-recorded after
 * every change. A visible cursor is drawn into the page because headless video
 * does not show the system pointer, and steps run with a human pace.
 *
 * Execution flow:
 *   1. `STEP_ACTIONS`  one strategy per step type
 *   2. `recordFlow`    runs the steps inside a recording browser context
 *   3. `encodeVideo`   MP4 or GIF through FFmpeg when it is installed
 *   4. `recordDemo`    public API
 */

const FRAME_PRESETS = Object.freeze({
  desktop: {viewport: {width: 1440, height: 900}, deviceScaleFactor: 1},
  laptop: {viewport: {width: 1280, height: 800}, deviceScaleFactor: 1},
  mobile: {viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true},
  vertical: {viewport: {width: 540, height: 960}, deviceScaleFactor: 2, isMobile: true, hasTouch: true},
  square: {viewport: {width: 1080, height: 1080}, deviceScaleFactor: 1},
});

const DEFAULT_STEP_PAUSE_MS = 600;

/** A pointer drawn into the page, so viewers can follow what is clicked. */
const CURSOR_SCRIPT = `
(() => {
  if (window.__zankerCursor) return;
  window.__zankerCursor = true;
  const dot = document.createElement('div');
  dot.setAttribute('aria-hidden', 'true');
  dot.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;' +
    'background:rgba(20,20,20,.35);border:2px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.35);pointer-events:none;' +
    'z-index:2147483647;transition:transform .12s ease, background .12s ease;';
  const attach = () => document.body && document.body.appendChild(dot);
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', attach) : attach();
  addEventListener('mousemove', (event) => { dot.style.left = event.clientX + 'px'; dot.style.top = event.clientY + 'px'; }, true);
  addEventListener('mousedown', () => { dot.style.transform = 'scale(.75)'; dot.style.background = 'rgba(20,20,20,.6)'; }, true);
  addEventListener('mouseup', () => { dot.style.transform = 'scale(1)'; dot.style.background = 'rgba(20,20,20,.35)'; }, true);
})();`;

async function moveTo(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {steps: 18});
}

/** What each step type does. Unknown types are rejected before recording starts. */
const STEP_ACTIONS = Object.freeze({
  goto: async (page, step, baseUrl) => page.goto(new URL(step.url || '/', baseUrl).href, {waitUntil: 'networkidle'}),
  click: async (page, step) => {
    await moveTo(page, step.selector);
    await page.locator(step.selector).first().click();
  },
  hover: async (page, step) => moveTo(page, step.selector),
  type: async (page, step) => {
    await moveTo(page, step.selector);
    await page.locator(step.selector).first().click();
    await page.keyboard.type(String(step.text || ''), {delay: step.delay || 55});
  },
  press: async (page, step) => page.keyboard.press(step.key),
  scroll: async (page, step) => page.mouse.wheel(0, Number(step.y || 600)),
  wait: async (page, step) => page.waitForTimeout(Number(step.ms || 800)),
  waitFor: async (page, step) => page.locator(step.selector).first().waitFor({timeout: Number(step.ms || 10000)}),
});

function validateSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('The steps file must hold a non-empty JSON array');
  const unknown = steps.filter((step) => !STEP_ACTIONS[step.action]).map((step) => step.action);
  if (unknown.length) throw new Error(`Unknown step actions: ${unknown.join(', ')}. Use ${Object.keys(STEP_ACTIONS).join(', ')}`);
  return steps;
}

async function recordFlow({chromium, url, steps, preset, directory, pauseMs}) {
  const browser = await chromium.launch({headless: true});
  try {
    const context = await browser.newContext({...preset, recordVideo: {dir: directory, size: preset.viewport}});
    await context.addInitScript(CURSOR_SCRIPT);
    const page = await context.newPage();
    await page.goto(url, {waitUntil: 'networkidle'});
    await page.waitForTimeout(pauseMs);
    for (const step of steps) {
      await STEP_ACTIONS[step.action](page, step, url);
      await page.waitForTimeout(step.pause ?? pauseMs);
    }
    const video = page.video();
    await context.close();
    const recorded = await video.path();
    const target = path.join(directory, 'demo.webm');
    fs.renameSync(recorded, target);
    return target;
  } finally {
    await browser.close();
  }
}

/** FFmpeg encoders by output format; `size` is the delivered frame in device pixels. */
const ENCODERS = Object.freeze({
  mp4: (input, output, size) => ['-y', '-i', input, '-vf', `scale=${size.width}:${size.height}:flags=lanczos`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', output],
  gif: (input, output, size) => ['-y', '-i', input, '-vf',
    `fps=15,scale=${Math.min(size.width, 800)}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`, output],
});

/**
 * Playwright records the page in CSS pixels and only ever scales a frame down,
 * so the recording uses the viewport size and the encoder brings it to device pixels.
 */
function deliveredSize(preset) {
  return {width: preset.viewport.width * preset.deviceScaleFactor, height: preset.viewport.height * preset.deviceScaleFactor};
}

function upscaleNote(preset, format) {
  if (preset.deviceScaleFactor === 1 || format === 'webm') return null;
  const size = deliveredSize(preset);
  return `Recorded at ${preset.viewport.width}x${preset.viewport.height} CSS pixels and upscaled to ${size.width}x${size.height}: Playwright video does not capture device pixels, so fine text is softer than a ${preset.deviceScaleFactor}x screenshot.`;
}

function encodeVideo(input, format, preset) {
  if (format === 'webm') return {file: input, note: null};
  const ffmpeg = spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'});
  if (ffmpeg.status !== 0) return {file: input, note: `FFmpeg not found: kept WebM instead of ${format}.`};
  const output = input.replace(/\.webm$/, `.${format}`);
  const run = spawnSync('ffmpeg', ENCODERS[format](input, output, deliveredSize(preset)), {encoding: 'utf8'});
  if (run.status !== 0) return {file: input, note: `FFmpeg failed: ${String(run.stderr).trim().split('\n').pop()}`};
  return {file: output, note: null};
}

/**
 * @param {object} options
 * @param {string} options.project Absolute path of the project.
 * @param {string} options.url Running app URL where the demo starts.
 * @param {string} options.steps JSON file with the steps, relative to the project.
 * @param {string} [options.frame] desktop, laptop, mobile, vertical (9:16) or square.
 * @param {string} [options.format] webm, mp4 or gif.
 * @param {string} [options.name] Folder name under `.zanker/demos/`.
 * @param {number|string} [options.pause] Milliseconds between steps.
 * @param {(searchRoots: string[]) => Promise<object|null>} [options.loadChromium] Seam for tests.
 * @returns {Promise<object>} Paths of the recording and notes.
 */
export async function recordDemo(options) {
  const project = path.resolve(options.project);
  if (!options.url) throw new Error('--url required');
  if (!options.steps) throw new Error('--steps required');
  const preset = FRAME_PRESETS[options.frame || 'desktop'];
  if (!preset) throw new Error(`--frame must be one of ${Object.keys(FRAME_PRESETS).join(', ')}`);
  const format = String(options.format || 'mp4');
  if (!['webm', ...Object.keys(ENCODERS)].includes(format)) throw new Error('--format must be webm, mp4 or gif');
  const steps = validateSteps(readJsonFile(resolveWithin(project, String(options.steps))));
  const chromium = await (options.loadChromium || resolveChromium)(dependencySearchRoots(project));
  if (!chromium) throw new Error('Playwright is required to record a demo. Install it in the project or in the plugin data folder, with approval.');
  const directory = resolveWithin(project, path.join('.zanker', 'demos', toSafeSlug(options.name || `${Date.now()}`)));
  fs.mkdirSync(directory, {recursive: true});
  const recorded = await recordFlow({chromium, url: String(options.url), steps, preset, directory, pauseMs: Number(options.pause || DEFAULT_STEP_PAUSE_MS)});
  const encoded = encodeVideo(recorded, format, preset);
  const result = {video: encoded.file, source: recorded, frame: options.frame || 'desktop', steps: steps.length,
    notes: [encoded.note, encoded.note ? null : upscaleNote(preset, format)].filter(Boolean)};
  writeJsonFile(path.join(directory, 'demo.json'), result);
  return result;
}
