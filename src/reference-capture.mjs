import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {resolveWithin, toPosixPath, toSafeSlug, writeJsonFile, dependencySearchRoots} from './common.mjs';
import {resolveChromium} from './browser.mjs';

/**
 * Downloads the static files of one reference page so its look, effects and
 * behaviors can be reverse engineered from the real source instead of guessed
 * from a screenshot.
 *
 * One capture is one page view: the files a browser loads to render it, plus the
 * stylesheets, chunks, fonts, models and source maps those files reference. It
 * never crawls other pages, never sends credentials, and never goes past a login.
 *
 * Execution flow, in the order this file defines it:
 *   1. `AssetStore`           writes each file once, inside the capture directory
 *   2. `discoverReferences`   finds the URLs an HTML, CSS or JS file points at
 *   3. `downloadInto`         plain HTTP download into the store
 *   4. `collectRuntimeFacts`  runs inside the page: animations, fonts, globals
 *   5. collectors             wget, Playwright, and the fetch completion pass
 *   6. `captureReference`     public API
 */

const CAPTURE_LIMITS = Object.freeze({
  maxAssetBytes: 25 * 1024 * 1024,
  maxTotalBytes: 250 * 1024 * 1024,
  maxAssets: 2000,
  maxScrollFrames: 40,
  navigationTimeoutMs: 45000,
  requestTimeoutMs: 20000,
  wgetTimeoutMs: 300000,
  fetchConcurrency: 6,
  completionDepth: 3,
});

const DESKTOP_VIEWPORT = Object.freeze({width: 1440, height: 900});
const MOBILE_VIEWPORT = Object.freeze({width: 390, height: 844});

/** Identifies the capture honestly while still looking like a browser to CDNs. */
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ZankerReferenceCapture/1.0';

/** File kinds, first match wins, from the content type or the extension. */
const KIND_RULES = Object.freeze([
  ['sourcemap', (type, extension) => extension === '.map'],
  ['html', (type, extension) => type.includes('text/html') || ['.html', '.htm'].includes(extension)],
  ['css', (type, extension) => type.includes('text/css') || extension === '.css'],
  ['script', (type, extension) => /javascript|ecmascript/.test(type) || ['.js', '.mjs', '.cjs'].includes(extension)],
  ['font', (type, extension) => type.startsWith('font/') || ['.woff', '.woff2', '.ttf', '.otf', '.eot'].includes(extension)],
  ['image', (type, extension) => type.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico'].includes(extension)],
  ['video', (type, extension) => type.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m3u8'].includes(extension)],
  ['audio', (type, extension) => type.startsWith('audio/') || ['.mp3', '.ogg', '.wav'].includes(extension)],
  ['model', (type, extension) => ['.glb', '.gltf', '.bin', '.hdr', '.exr', '.ktx2', '.basis', '.drc', '.splinecode', '.riv', '.usdz'].includes(extension)],
  ['shader', (type, extension) => ['.glsl', '.frag', '.vert', '.wgsl'].includes(extension)],
  ['wasm', (type, extension) => type.includes('wasm') || extension === '.wasm'],
  ['json', (type, extension) => type.includes('json') || ['.json', '.lottie'].includes(extension)],
]);

/** Extension appended when a URL has none, so tools open the file correctly. */
const DEFAULT_EXTENSION = Object.freeze({html: '.html', css: '.css', script: '.js'});

/** Kinds whose text points at further files. */
const DISCOVERABLE_KINDS = new Set(['html', 'css', 'script']);

/** Asset URLs that appear as string literals inside scripts and inline data. */
const ASSET_STRING_PATTERN = /["'`]((?:https?:)?\/{0,2}[^"'`\s<>(){}]{1,300}?\.(?:glb|gltf|bin|hdr|exr|ktx2|basis|drc|mp4|webm|mov|mp3|ogg|wav|woff2?|ttf|otf|png|jpe?g|webp|avif|gif|svg|json|lottie|riv|splinecode|glsl|frag|vert|wasm)(?:\?[^"'`\s]*)?)["'`]/gi;

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function firstLine(message) {
  return String(message || '').split('\n')[0].slice(0, 240);
}

function normalizeUrl(value) {
  const url = new URL(value);
  url.hash = '';
  return url.href;
}

/** Magic bytes, for files whose URL has no extension, such as image CDN endpoints. */
const BYTE_SIGNATURES = Object.freeze([
  ['image', (head) => head.subarray(0, 4).toString('latin1') === '\x89PNG'],
  ['image', (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff],
  ['image', (head) => head.subarray(0, 4).toString('latin1') === 'GIF8'],
  ['image', (head) => head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP'],
  ['image', (head) => /^ftypavi[fs]/.test(head.subarray(4, 12).toString('latin1'))],
  ['video', (head) => head.subarray(4, 8).toString('latin1') === 'ftyp'],
  ['video', (head) => head.readUInt32BE(0) === 0x1a45dfa3],
  ['font', (head) => ['wOFF', 'wOF2'].includes(head.subarray(0, 4).toString('latin1'))],
  ['model', (head) => head.subarray(0, 4).toString('latin1') === 'glTF'],
  ['wasm', (head) => head.subarray(0, 4).toString('latin1') === '\0asm'],
  ['image', (head) => /<svg[\s>]/i.test(head.toString('utf8'))],
]);

function sniffKind(body) {
  if (!body || body.length < 12) return 'other';
  const head = body.subarray(0, 256);
  const signature = BYTE_SIGNATURES.find(([, matches]) => matches(head));
  return signature ? signature[0] : 'other';
}

function detectKind(contentType, url, body) {
  const type = String(contentType || '').toLowerCase();
  const extension = path.extname(new URL(url).pathname).toLowerCase();
  const rule = KIND_RULES.find(([, matches]) => matches(type, extension));
  return rule ? rule[0] : sniffKind(body);
}

function sanitizeSegment(segment) {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    decoded = segment;
  }
  const safe = decoded.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 120);
  if (safe === '.' || safe === '..') return '_';
  return safe;
}

function insertBeforeExtension(fileName, suffix) {
  const extension = path.extname(fileName);
  return `${fileName.slice(0, fileName.length - extension.length)}${suffix}${extension}`;
}

/**
 * Every file of one capture, written once and indexed by URL.
 */
export class AssetStore {
  #directory;
  #limits;
  #byUrl = new Map();
  #usedPaths = new Set();
  #failures = [];
  #totalBytes = 0;

  constructor(directory, limits) {
    this.#directory = directory;
    this.#limits = limits;
  }

  has(url) {
    return this.#byUrl.has(normalizeUrl(url));
  }

  recordFailure(url, reason) {
    if (this.#failures.length < 200) this.#failures.push({url, reason: firstLine(reason)});
    return null;
  }

  #refusal(bytes) {
    if (this.#byUrl.size >= this.#limits.maxAssets) return 'asset count limit reached';
    if (bytes > this.#limits.maxAssetBytes) return 'file over the per-asset size limit';
    if (this.#totalBytes + bytes > this.#limits.maxTotalBytes) return 'capture over the total size limit';
    return null;
  }

  #allocatePath(url, kind) {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean).map(sanitizeSegment);
    const isDirectory = parsed.pathname.endsWith('/') || segments.length === 0;
    if (isDirectory) segments.push(`index${DEFAULT_EXTENSION[kind] || '.html'}`);
    let fileName = segments.pop();
    if (!path.extname(fileName) && DEFAULT_EXTENSION[kind]) fileName += DEFAULT_EXTENSION[kind];
    if (parsed.search) fileName = insertBeforeExtension(fileName, `__${sha256(Buffer.from(parsed.search)).slice(0, 8)}`);
    const candidate = path.posix.join('assets', sanitizeSegment(parsed.host), ...segments, fileName);
    if (!this.#usedPaths.has(candidate.toLowerCase())) return candidate;
    return insertBeforeExtension(candidate, `__${sha256(Buffer.from(url)).slice(0, 8)}`);
  }

  #register(urls, entry) {
    this.#usedPaths.add(entry.path.toLowerCase());
    this.#totalBytes += entry.bytes;
    for (const url of urls) this.#byUrl.set(normalizeUrl(url), entry);
    return entry;
  }

  /**
   * Writes a downloaded body and indexes it under its request and final URL.
   *
   * @returns {object|null} The entry, or null when a limit refused the file.
   */
  save(url, body, contentType, source, finalUrl = url) {
    const existing = this.#byUrl.get(normalizeUrl(url)) || this.#byUrl.get(normalizeUrl(finalUrl));
    if (existing) return this.alias(url, existing.url);
    const refusal = this.#refusal(body.length);
    if (refusal) return this.recordFailure(url, refusal);
    const kind = detectKind(contentType, finalUrl, body);
    const relativePath = this.#allocatePath(finalUrl, kind);
    const absolutePath = resolveWithin(this.#directory, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), {recursive: true});
    fs.writeFileSync(absolutePath, body);
    const entry = {url: normalizeUrl(finalUrl), path: relativePath, contentType: String(contentType || ''), kind, bytes: body.length, sha256: sha256(body), source};
    return this.#register([url, finalUrl], entry);
  }

  /**
   * Indexes a file another tool already wrote inside the capture directory.
   *
   * @param {string[]} urls The file's URL first, then any alias that serves it.
   */
  adopt(urls, absolutePath, source) {
    if (this.has(urls[0])) return this.#byUrl.get(normalizeUrl(urls[0]));
    const body = fs.readFileSync(absolutePath);
    const refusal = this.#refusal(body.length);
    if (refusal) return this.recordFailure(urls[0], refusal);
    const relativePath = toPosixPath(path.relative(this.#directory, absolutePath));
    const entry = {url: normalizeUrl(urls[0]), path: relativePath, contentType: '', kind: detectKind('', urls[0], body), bytes: body.length, sha256: sha256(body), source};
    return this.#register(urls, entry);
  }

  /**
   * Indexes an already stored file under another URL that serves it, such as the
   * address a redirect started from.
   *
   * @returns {object|null} The entry, or null when the target is not stored.
   */
  alias(url, targetUrl) {
    const entry = this.#byUrl.get(normalizeUrl(targetUrl));
    if (!entry) return null;
    if (!this.has(url)) this.#byUrl.set(normalizeUrl(url), entry);
    return entry;
  }

  get(url) {
    return this.#byUrl.get(normalizeUrl(url)) || null;
  }

  entries() {
    return [...new Set(this.#byUrl.values())];
  }

  failures() {
    return this.#failures.slice();
  }

  readText(entry) {
    return fs.readFileSync(path.join(this.#directory, entry.path), 'utf8');
  }
}

function resolveCandidate(value, baseUrl) {
  const trimmed = String(value || '').trim();
  if (!trimmed || /^(data|blob|javascript|mailto|tel|about):/i.test(trimmed) || trimmed.startsWith('#')) return null;
  try {
    const resolved = new URL(trimmed.replace(/&amp;/g, '&'), baseUrl);
    if (!['http:', 'https:'].includes(resolved.protocol)) return null;
    return normalizeUrl(resolved.href);
  } catch {
    return null;
  }
}

function parseAttributes(attributeText) {
  const attributes = {};
  for (const match of attributeText.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? '';
  }
  return attributes;
}

function splitSourceSet(value) {
  return String(value || '').split(',').map((candidate) => candidate.trim().split(/\s+/)[0]).filter(Boolean);
}

const LINK_RELATIONS = /stylesheet|preload|modulepreload|icon|apple-touch-icon|manifest|mask-icon/i;

function discoverInHtml(text, pageUrl) {
  const baseMatch = /<base\s[^>]*href\s*=\s*["']([^"']+)["']/i.exec(text);
  const baseUrl = baseMatch ? resolveCandidate(baseMatch[1], pageUrl) || pageUrl : pageUrl;
  const found = [];
  for (const match of text.matchAll(/<(link|script|img|source|video|audio|track|image|use|embed|object)\b([^>]*)>/gi)) {
    const tag = match[1].toLowerCase();
    const attributes = parseAttributes(match[2]);
    if (tag === 'link' && !LINK_RELATIONS.test(attributes.rel || '')) continue;
    const singles = [attributes.src, attributes.href, attributes['xlink:href'], attributes['data-src'], attributes.poster, attributes.data];
    const sets = [...splitSourceSet(attributes.srcset), ...splitSourceSet(attributes['data-srcset'])];
    found.push(...[...singles, ...sets].map((value) => resolveCandidate(value, baseUrl)));
  }
  for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) found.push(...discoverInCss(match[1], baseUrl));
  for (const match of text.matchAll(/style\s*=\s*"([^"]*url\([^"]*)"/gi)) found.push(...discoverInCss(match[1], baseUrl));
  found.push(...discoverAssetStrings(text, baseUrl));
  return found;
}

function discoverInCss(text, sourceUrl) {
  const found = [];
  for (const match of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) found.push(resolveCandidate(match[2], sourceUrl));
  for (const match of text.matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)['"]/g)) found.push(resolveCandidate(match[1], sourceUrl));
  return found;
}

function discoverAssetStrings(text, baseUrl) {
  return [...text.matchAll(ASSET_STRING_PATTERN)].map((match) => resolveCandidate(match[1], baseUrl));
}

function discoverInScript(text, sourceUrl, pageUrl) {
  const found = [];
  for (const match of text.matchAll(/(?:import|export)\s*(?:[\w*{}\s,$]+from\s*)?["'](\.{0,2}\/[^"']+)["']/g)) found.push(resolveCandidate(match[1], sourceUrl));
  for (const match of text.matchAll(/import\(\s*["'](\.{0,2}\/[^"']+)["']\s*\)/g)) found.push(resolveCandidate(match[1], sourceUrl));
  found.push(...discoverAssetStrings(text, pageUrl));
  return found;
}

function discoverSourceMap(text, sourceUrl) {
  const match = /[#@]\s*sourceMappingURL=([^\s'"*]+)/.exec(text.slice(-4000));
  return match ? [resolveCandidate(match[1], sourceUrl)] : [];
}

/** One discoverer per text kind. */
const DISCOVERERS = Object.freeze({
  html: (text, entry, pageUrl) => discoverInHtml(text, entry.url || pageUrl),
  css: (text, entry) => [...discoverInCss(text, entry.url), ...discoverSourceMap(text, entry.url)],
  script: (text, entry, pageUrl) => [...discoverInScript(text, entry.url, pageUrl), ...discoverSourceMap(text, entry.url)],
});

/**
 * @param {object} entry A stored file of a discoverable kind.
 * @param {string} text Its contents.
 * @param {string} pageUrl URL of the captured page, the base for document-relative strings.
 * @returns {string[]} Unique absolute URLs the file references.
 */
export function discoverReferences(entry, text, pageUrl) {
  const discover = DISCOVERERS[entry.kind];
  if (!discover) return [];
  return [...new Set(discover(text, entry, pageUrl).filter(Boolean))];
}

async function downloadInto(store, url, limits) {
  try {
    const response = await fetch(url, {
      headers: {'user-agent': USER_AGENT, accept: '*/*'},
      redirect: 'follow',
      signal: AbortSignal.timeout(limits.requestTimeoutMs),
    });
    if (!response.ok) return store.recordFailure(url, `HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > limits.maxAssetBytes) return store.recordFailure(url, 'file over the per-asset size limit');
    const body = Buffer.from(await response.arrayBuffer());
    return store.save(url, body, response.headers.get('content-type') || '', 'fetch', response.url || url);
  } catch (error) {
    return store.recordFailure(url, error.message);
  }
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  };
  await Promise.all(Array.from({length: Math.min(concurrency, items.length)}, lane));
  return results;
}

/**
 * Follows references from the files already stored, a few levels deep, and
 * downloads what no collector fetched: CSS backgrounds for other breakpoints,
 * hover images, fonts not used yet, lazy chunks, models, and source maps.
 */
async function completeReferences(store, pageUrl, limits) {
  let frontier = store.entries().filter((entry) => DISCOVERABLE_KINDS.has(entry.kind));
  let downloaded = 0;
  for (let depth = 0; depth < limits.completionDepth && frontier.length > 0; depth++) {
    const wanted = [...new Set(frontier.flatMap((entry) => discoverReferences(entry, store.readText(entry), pageUrl)))]
      .filter((url) => !store.has(url));
    const fetched = (await mapWithConcurrency(wanted, limits.fetchConcurrency, (url) => downloadInto(store, url, limits))).filter(Boolean);
    downloaded += fetched.length;
    frontier = fetched.filter((entry) => DISCOVERABLE_KINDS.has(entry.kind));
  }
  return downloaded;
}

/**
 * Runs inside the reference page. Self-contained: Playwright serializes it.
 *
 * @returns {object} Animations, fonts, library globals, canvases, root custom
 *   properties, data attributes, fixed and sticky elements, and videos.
 */
function collectRuntimeFacts() {
  const describe = (node) => {
    if (!node || !node.tagName) return null;
    const identifier = node.id ? `#${node.id}` : '';
    const classNames = typeof node.className === 'string' ? node.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
    return `${node.tagName.toLowerCase()}${identifier}${classNames.length ? '.' + classNames.join('.') : ''}`;
  };
  const finite = (value) => (Number.isFinite(value) ? value : String(value));
  const animations = document.getAnimations().slice(0, 150).map((animation) => {
    const effect = animation.effect;
    const timing = effect && effect.getComputedTiming ? effect.getComputedTiming() : {};
    const keyframes = effect && effect.getKeyframes ? effect.getKeyframes().slice(0, 6) : [];
    return {
      type: animation.constructor.name,
      name: animation.animationName || animation.transitionProperty || animation.id || null,
      target: describe(effect && effect.target),
      duration: finite(timing.duration), delay: finite(timing.delay), easing: timing.easing,
      iterations: finite(timing.iterations), direction: timing.direction, fill: timing.fill,
      playState: animation.playState,
      timeline: animation.timeline ? animation.timeline.constructor.name : null,
      keyframes: JSON.parse(JSON.stringify(keyframes)),
    };
  });
  const globalNames = ['gsap', 'ScrollTrigger', 'ScrollSmoother', 'SplitText', 'THREE', 'Lenis', 'lenis', 'LocomotiveScroll',
    'lottie', 'bodymovin', 'barba', 'Swup', 'Swiper', 'Splide', 'EmblaCarousel', 'anime', 'PIXI', 'Matter', 'p5',
    'Splitting', 'SplitType', 'rive', 'Webflow', '__NEXT_DATA__', '__NUXT__', 'Alpine', 'htmx', 'jQuery', 'Vue'];
  const versions = {
    gsap: window.gsap && window.gsap.version,
    three: window.THREE && window.THREE.REVISION,
    jquery: window.jQuery && window.jQuery.fn && window.jQuery.fn.jquery,
  };
  const rootStyle = getComputedStyle(document.documentElement);
  const customProperties = {};
  for (let index = 0; index < rootStyle.length && Object.keys(customProperties).length < 300; index++) {
    const name = rootStyle[index];
    if (name.startsWith('--')) customProperties[name] = rootStyle.getPropertyValue(name).trim();
  }
  const elements = [...document.querySelectorAll('body *')].slice(0, 6000);
  const dataAttributes = {};
  const positioned = [];
  for (const element of elements) {
    for (const attribute of element.attributes) {
      if (attribute.name.startsWith('data-')) dataAttributes[attribute.name] = (dataAttributes[attribute.name] || 0) + 1;
    }
    const position = getComputedStyle(element).position;
    if ((position === 'fixed' || position === 'sticky') && positioned.length < 30) positioned.push({position, selector: describe(element)});
  }
  const bodyStyle = getComputedStyle(document.body);
  return {
    document: {
      title: document.title, lang: document.documentElement.lang,
      scrollHeight: document.documentElement.scrollHeight, scrollY: window.scrollY,
      viewport: {width: innerWidth, height: innerHeight},
      rootClasses: String(document.documentElement.className).slice(0, 300),
      bodyClasses: String(document.body.className).slice(0, 300),
      body: {fontFamily: bodyStyle.fontFamily, color: bodyStyle.color, backgroundColor: bodyStyle.backgroundColor},
    },
    animations,
    globals: globalNames.filter((name) => window[name] !== undefined),
    versions: Object.fromEntries(Object.entries(versions).filter(([, value]) => value)),
    fonts: [...document.fonts].filter((font) => font.status === 'loaded').slice(0, 40)
      .map((font) => ({family: font.family.replace(/["']/g, ''), weight: font.weight, style: font.style, display: font.display})),
    canvases: [...document.querySelectorAll('canvas')].slice(0, 20).map((canvas) => ({
      selector: describe(canvas), engine: canvas.getAttribute('data-engine'), width: canvas.width, height: canvas.height,
      position: getComputedStyle(canvas).position,
    })),
    videos: [...document.querySelectorAll('video')].slice(0, 10).map((video) => ({
      src: video.currentSrc || video.src, autoplay: video.autoplay, loop: video.loop, muted: video.muted, poster: video.poster,
    })),
    customProperties,
    dataAttributes: Object.entries(dataAttributes).sort((first, second) => second[1] - first[1]).slice(0, 40),
    positioned,
  };
}

/** Parks the pointer at a point and returns a viewport screenshot. */
async function screenshotWithPointer(page, x, y) {
  await page.mouse.move(x, y, {steps: 8});
  await page.waitForTimeout(400);
  return page.screenshot();
}

/**
 * Scrolls with the wheel, as a person does, so smooth-scroll libraries and
 * scroll-triggered timelines run, and keeps one viewport frame per step.
 */
async function recordScrollFrames(page, captureDirectory, limits) {
  const framesDirectory = path.join(captureDirectory, 'frames');
  fs.mkdirSync(framesDirectory, {recursive: true});
  await page.mouse.move(DESKTOP_VIEWPORT.width / 2, DESKTOP_VIEWPORT.height / 2);
  const frames = [];
  let previous = null;
  for (let index = 0; index < limits.maxScrollFrames; index++) {
    const image = await page.screenshot();
    if (previous && image.equals(previous)) break;
    const file = `frames/${String(index).padStart(4, '0')}.png`;
    fs.writeFileSync(path.join(captureDirectory, file), image);
    frames.push(file);
    previous = image;
    await page.mouse.wheel(0, Math.round(DESKTOP_VIEWPORT.height * 0.75));
    await page.waitForTimeout(500);
  }
  return frames;
}

async function recordPointerFrames(page, captureDirectory) {
  const points = [['pointer-left', 0.2, 0.4], ['pointer-right', 0.8, 0.6]];
  const files = [];
  for (const [name, horizontal, vertical] of points) {
    const image = await screenshotWithPointer(page, DESKTOP_VIEWPORT.width * horizontal, DESKTOP_VIEWPORT.height * vertical);
    const file = `frames/${name}.png`;
    fs.writeFileSync(path.join(captureDirectory, file), image);
    files.push(file);
  }
  return files;
}

async function navigate(page, url, limits) {
  try {
    await page.goto(url, {waitUntil: 'networkidle', timeout: limits.navigationTimeoutMs});
    return null;
  } catch (error) {
    if (!/^https?:/.test(page.url())) throw error;
    return `Network never went idle (${firstLine(error.message)}); captured the page as it stood.`;
  }
}

async function saveBrowserResponse(store, response) {
  if (response.request().method() !== 'GET') return;
  const status = response.status();
  if (status < 200 || status >= 300) return;
  const responseUrl = response.url();
  if (!/^https?:/.test(responseUrl) || store.has(responseUrl)) return;
  const body = await response.body();
  store.save(responseUrl, body, response.headers()['content-type'] || '', 'playwright');
}

async function settle(page, milliseconds) {
  await page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true));
  await page.waitForTimeout(milliseconds);
}

async function recordBrowserVisit(browser, request) {
  const {captureDirectory, store, limits, url} = request;
  const videoDirectory = path.join(captureDirectory, '.video');
  const browserContext = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    deviceScaleFactor: 1,
    userAgent: USER_AGENT,
    recordHar: {path: path.join(captureDirectory, 'network.har'), content: 'omit'},
    ...(request.video ? {recordVideo: {dir: videoDirectory, size: DESKTOP_VIEWPORT}} : {}),
  });
  const page = await browserContext.newPage();
  const pendingSaves = [];
  page.on('response', (response) => pendingSaves.push(saveBrowserResponse(store, response).catch(() => null)));
  const limitations = [];
  limitations.push(await navigate(page, url, limits));
  await settle(page, 800);
  const atLoad = await page.evaluate(collectRuntimeFacts);
  fs.mkdirSync(path.join(captureDirectory, 'screenshots'), {recursive: true});
  await page.screenshot({path: path.join(captureDirectory, 'screenshots', '1440x900.png'), fullPage: true, animations: 'disabled'});
  const frames = request.frames ? await recordScrollFrames(page, captureDirectory, limits) : [];
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page, 600);
  const pointerFrames = request.frames ? await recordPointerFrames(page, captureDirectory) : [];
  const afterScroll = await page.evaluate(collectRuntimeFacts);
  fs.writeFileSync(path.join(captureDirectory, 'dom.html'), await page.content());
  await page.setViewportSize(MOBILE_VIEWPORT);
  await settle(page, 800);
  await page.screenshot({path: path.join(captureDirectory, 'screenshots', '390x844.png'), fullPage: true, animations: 'disabled'});
  const finalUrl = page.url();
  const video = page.video ? page.video() : null;
  await Promise.all(pendingSaves);
  await browserContext.close();
  const videoFile = video ? moveVideo(await video.path(), captureDirectory, videoDirectory) : null;
  writeJsonFile(path.join(captureDirectory, 'runtime.json'), {atLoad, afterScroll});
  return {
    finalUrl,
    files: {
      dom: 'dom.html', har: 'network.har', runtime: 'runtime.json', video: videoFile,
      screenshots: ['screenshots/1440x900.png', 'screenshots/390x844.png'], frames: [...frames, ...pointerFrames],
    },
    limitations: [...limitations.filter(Boolean),
      'Playwright: one headless Chromium visit; hover, click and drag states were not exercised beyond two pointer positions.'],
  };
}

function moveVideo(recordedPath, captureDirectory, videoDirectory) {
  const target = path.join(captureDirectory, 'motion.webm');
  fs.renameSync(recordedPath, target);
  fs.rmSync(videoDirectory, {recursive: true, force: true});
  return 'motion.webm';
}

function walkFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, {withFileTypes: true, recursive: true})
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath || entry.path, entry.name));
}

/**
 * Rebuilds the URLs wget saved a file for, from its `host/path` layout: the
 * file's own URL, plus the directory URL for an `index.html` and the
 * extensionless URL for a page `--adjust-extension` renamed.
 */
function urlsForWgetFile(assetsDirectory, filePath, protocol) {
  const relative = toPosixPath(path.relative(assetsDirectory, filePath));
  const [host, ...rest] = relative.split('/');
  const fileUrl = `${protocol}//${host}/${rest.join('/')}`;
  const aliases = [
    fileUrl.endsWith('/index.html') ? fileUrl.slice(0, -'index.html'.length) : null,
    fileUrl.endsWith('.html') ? fileUrl.slice(0, -'.html'.length) : null,
  ];
  return [fileUrl, ...aliases.filter(Boolean)];
}

/** Runs a command without blocking the event loop, bounded by a timeout. */
function runProcess(command, argumentList, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, argumentList, {stdio: ['ignore', 'ignore', 'pipe']});
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({status: null, stderr: error.message});
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({status, stderr});
    });
  });
}

const WGET_ARGUMENTS = Object.freeze([
  '--page-requisites', '--span-hosts', '--adjust-extension', '--no-verbose',
  '--tries=2', '--timeout=20', '--wait=0.2', '--random-wait', '--no-parent',
]);

/** Collectors, run in this order. Each one returns null when it cannot run here. */
const COLLECTORS = Object.freeze([
  {
    name: 'wget',
    prepare: async () => (spawnSync('wget', ['--version'], {stdio: 'ignore'}).status === 0 ? {} : null),
    collect: async (request) => {
      const assetsDirectory = path.join(request.captureDirectory, 'assets');
      const quota = `--quota=${Math.floor(request.limits.maxTotalBytes / (1024 * 1024))}m`;
      const run = await runProcess('wget', [...WGET_ARGUMENTS, quota, '--user-agent', USER_AGENT, '--directory-prefix', assetsDirectory, request.url],
        request.limits.wgetTimeoutMs);
      const protocol = new URL(request.url).protocol;
      const adopted = walkFiles(assetsDirectory).map((file) => request.store.adopt(urlsForWgetFile(assetsDirectory, file, protocol), file, 'wget')).filter(Boolean);
      if (adopted.length === 0) throw new Error(`wget saved nothing (exit ${run.status}): ${firstLine(String(run.stderr).trim().split('\n').pop())}`);
      return {finalUrl: request.url, files: {}, limitations: ['wget: static files only; it does not run JavaScript, and it honors robots.txt.']};
    },
  },
  {
    name: 'playwright',
    prepare: async (request) => {
      const chromium = await request.loadChromium(request.searchRoots);
      return chromium ? {chromium} : null;
    },
    collect: async (request) => {
      const browser = await request.chromium.launch({headless: true});
      try {
        return await recordBrowserVisit(browser, request);
      } finally {
        await browser.close();
      }
    },
  },
]);

/** Plain HTTP fallback for the page itself, when no collector produced it. */
async function fetchPage(request) {
  const entry = await downloadInto(request.store, request.url, request.limits);
  if (!entry) throw new Error(`Could not download ${request.url}: ${request.store.failures().at(-1)?.reason || 'unknown error'}`);
  return {finalUrl: entry.url, files: {}, limitations: ['fetch: page downloaded over HTTP without running JavaScript.']};
}

async function runCollectors(request) {
  const wanted = COLLECTORS.filter((collector) => request.engine === 'auto' || collector.name === request.engine);
  const visits = [];
  const attempts = [];
  for (const collector of wanted) {
    const extension = await collector.prepare(request);
    if (!extension) {
      attempts.push(`${collector.name}: not available`);
      continue;
    }
    try {
      visits.push({collector: collector.name, ...(await collector.collect({...request, ...extension}))});
      attempts.push(`${collector.name}: ok`);
    } catch (error) {
      attempts.push(`${collector.name}: ${firstLine(error.message)}`);
    }
  }
  if (visits.length === 0 && request.engine !== 'auto' && request.engine !== 'fetch') {
    throw new Error(`The ${request.engine} collector did not run. ${attempts.join('; ')}`);
  }
  for (const visit of visits) request.store.alias(request.url, visit.finalUrl);
  if (!request.store.get(request.url)) visits.push({collector: 'fetch', ...(await fetchPage(request))});
  return {visits, attempts};
}

function mergeVisits(visits) {
  const files = Object.assign({}, ...visits.map((visit) => visit.files));
  const browserVisit = visits.find((visit) => visit.collector === 'playwright');
  return {
    collectors: visits.map((visit) => visit.collector),
    finalUrl: (browserVisit || visits[0]).finalUrl,
    files,
    limitations: visits.flatMap((visit) => visit.limitations),
  };
}

function writePageCopy(store, captureDirectory, pageUrl, requestUrl) {
  const entry = store.get(pageUrl) || store.get(requestUrl) || store.entries().find((candidate) => candidate.kind === 'html');
  if (!entry) return null;
  fs.copyFileSync(path.join(captureDirectory, entry.path), path.join(captureDirectory, 'page.html'));
  return 'page.html';
}

function gitignoreWarning(project) {
  const check = spawnSync('git', ['check-ignore', '-q', '.zanker/references'], {cwd: project, stdio: 'ignore'});
  if (check.status !== 1) return null;
  return 'The project does not ignore .zanker/: add it to .gitignore so captured third-party files are never committed.';
}

function timestamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

function parseReferenceUrl(value) {
  if (!value) throw new Error('--url required');
  const url = new URL(String(value));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP(S) reference URLs can be captured');
  if (url.username || url.password) throw new Error('A reference URL must not carry credentials');
  url.hash = '';
  return url;
}

const ENGINES = new Set(['auto', 'wget', 'playwright', 'fetch']);

function normalizeCaptureRequest(options) {
  const url = parseReferenceUrl(options.url);
  const engine = String(options.engine || 'auto');
  if (!ENGINES.has(engine)) throw new Error(`--engine must be one of ${[...ENGINES].join(', ')}`);
  const project = path.resolve(options.project);
  const id = toSafeSlug(options.id || `${url.host}${url.pathname}-${timestamp()}`);
  return {
    project, url: url.href, engine, id,
    frames: options.frames !== false,
    video: options.video !== false,
    limits: {...CAPTURE_LIMITS, ...(options.limits || {})},
    loadChromium: options.loadChromium || resolveChromium,
    searchRoots: dependencySearchRoots(project),
  };
}

function prepareCaptureDirectory(request) {
  const captureDirectory = resolveWithin(request.project, path.join('.zanker', 'references', request.id));
  if (fs.existsSync(captureDirectory)) throw new Error(`Capture ${request.id} already exists; pass another --id`);
  fs.mkdirSync(captureDirectory, {recursive: true});
  return captureDirectory;
}

function countByKind(entries) {
  const counts = {};
  for (const entry of entries) counts[entry.kind] = (counts[entry.kind] || 0) + 1;
  return counts;
}

function buildManifest({request, captureDirectory, merged, attempts, completed, store, pageFile}) {
  const assets = store.entries();
  return {
    id: request.id,
    url: request.url,
    finalUrl: merged.finalUrl,
    capturedAt: new Date().toISOString(),
    directory: captureDirectory,
    collectors: merged.collectors,
    attempts,
    files: {page: pageFile, ...merged.files},
    totals: {assets: assets.length, bytes: assets.reduce((sum, entry) => sum + entry.bytes, 0), byKind: countByKind(assets), completedByFetch: completed},
    assets,
    failures: store.failures(),
    limitations: [...merged.limitations, gitignoreWarning(request.project)].filter(Boolean),
    next: `analyze-reference.sh --project "${request.project}" --id ${request.id}`,
  };
}

function toSummary(manifest) {
  const {assets, failures, ...summary} = manifest;
  return {...summary, failures: failures.length, manifest: path.join(manifest.directory, 'capture.json')};
}

/**
 * Captures one reference page into `.zanker/references/<id>/`.
 *
 * @param {object} options
 * @param {string} options.project Absolute path of the user's project.
 * @param {string} options.url Reference page.
 * @param {'auto'|'wget'|'playwright'|'fetch'} [options.engine] `auto` runs every available collector.
 * @param {string} [options.id] Capture folder name.
 * @param {boolean} [options.frames] Record scroll and pointer frames (Playwright).
 * @param {boolean} [options.video] Record a video of the visit (Playwright).
 * @param {object} [options.limits] Overrides for the size and time limits.
 * @param {(searchRoots: string[]) => Promise<object|null>} [options.loadChromium] Seam for tests.
 * @returns {Promise<object>} Summary; the full manifest is `capture.json`.
 */
export async function captureReference(options) {
  const request = normalizeCaptureRequest(options);
  const captureDirectory = prepareCaptureDirectory(request);
  const store = new AssetStore(captureDirectory, request.limits);
  const {visits, attempts} = await runCollectors({...request, captureDirectory, store});
  const merged = mergeVisits(visits);
  const completed = await completeReferences(store, merged.finalUrl, request.limits);
  const pageFile = writePageCopy(store, captureDirectory, merged.finalUrl, request.url);
  const manifest = buildManifest({request, captureDirectory, merged, attempts, completed, store, pageFile});
  writeJsonFile(path.join(captureDirectory, 'capture.json'), manifest);
  return toSummary(manifest);
}
