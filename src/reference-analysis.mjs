import fs from 'node:fs';
import path from 'node:path';
import {readJsonFile, resolveWithin, toSafeSlug, writeJsonFile} from './common.mjs';

/**
 * Reverse engineers a captured reference page from its downloaded files.
 *
 * Reads what `captureReference` stored and answers the questions a faithful
 * reproduction needs: which tokens, type and breakpoints the page uses, which
 * keyframes, easings and scroll-driven rules move it, which libraries run it and
 * where in the code each effect is set up (file and line), which shaders draw it,
 * and which original sources its source maps expose.
 *
 * Execution flow, in the order this file defines it:
 *   1. `loadCorpus`          reads the text files of the capture once
 *   2. extractors            one per concern, each a pure function of the corpus
 *   3. `LIBRARY_SIGNATURES`  library detection with evidence and version
 *   4. `findEntryPoints`     where each effect is initialized, with line numbers
 *   5. `EFFECT_RULES`        candidate effects inferred from the signals
 *   6. `analyzeReference`    public API
 */

const MAX_ANALYZED_BYTES = 8 * 1024 * 1024;
const TEXT_KINDS = new Set(['html', 'css', 'script', 'shader', 'json', 'sourcemap']);
const MAX_SOURCE_FILES = 600;
const MAX_SHADERS = 24;

function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function loadCorpus(captureDirectory, manifest) {
  const files = manifest.assets
    .filter((entry) => TEXT_KINDS.has(entry.kind) && entry.bytes <= MAX_ANALYZED_BYTES)
    .map((entry) => ({file: entry.path, url: entry.url, kind: entry.kind, text: readText(path.join(captureDirectory, entry.path))}));
  const documents = ['dom.html', 'page.html']
    .filter((file) => fs.existsSync(path.join(captureDirectory, file)))
    .map((file) => ({file, url: manifest.finalUrl, kind: 'html', text: readText(path.join(captureDirectory, file))}));
  const html = [...documents, ...files.filter((entry) => entry.kind === 'html')];
  const inlineCss = html.flatMap((document) => [...document.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map((match) => ({file: `${document.file} <style>`, kind: 'css', text: match[1]})));
  const runtimePath = path.join(captureDirectory, 'runtime.json');
  return {
    html,
    css: [...files.filter((entry) => entry.kind === 'css'), ...inlineCss],
    scripts: files.filter((entry) => entry.kind === 'script'),
    shaders: files.filter((entry) => entry.kind === 'shader'),
    sourceMaps: files.filter((entry) => entry.kind === 'sourcemap'),
    json: files.filter((entry) => entry.kind === 'json'),
    assets: manifest.assets,
    runtime: fs.existsSync(runtimePath) ? readJsonFile(runtimePath) : null,
  };
}

function joinTexts(entries) {
  return entries.map((entry) => entry.text).join('\n');
}

/** Frequency table of regex matches, most frequent first. */
function rankMatches(text, pattern, limit, normalize = (value) => value) {
  const counts = new Map();
  for (const match of text.matchAll(pattern)) {
    const value = normalize(match[1] ?? match[0]);
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()].sort((first, second) => second[1] - first[1]).slice(0, limit).map(([value, count]) => ({value, count}));
}

function declarationValues(css, propertyPattern, limit) {
  const pattern = new RegExp(`(?:^|[;{\\s])(?:${propertyPattern})\\s*:\\s*([^;}{]+)`, 'gi');
  return rankMatches(css, pattern, limit, (value) => value.replace(/!important/i, '').trim().replace(/\s+/g, ' '));
}

function countPattern(text, pattern) {
  return (text.match(pattern) || []).length;
}

/** Reads a balanced `{...}` block starting at the brace at `openIndex`. */
function readBlock(text, openIndex) {
  let depth = 0;
  const end = Math.min(text.length, openIndex + 30000);
  for (let index = openIndex; index < end; index++) {
    if (text[index] === '{') depth++;
    if (text[index] !== '}') continue;
    depth--;
    if (depth === 0) return text.slice(openIndex, index + 1);
  }
  return text.slice(openIndex, openIndex + 900);
}

function extractKeyframes(cssFiles) {
  const found = new Map();
  for (const {file, text} of cssFiles) {
    for (const match of text.matchAll(/@(?:-webkit-|-moz-)?keyframes\s+([\w-]+)\s*\{/g)) {
      const existing = found.get(match[1]);
      if (existing) {
        existing.occurrences++;
        continue;
      }
      found.set(match[1], {name: match[1], file, body: readBlock(text, match.index + match[0].length - 1).slice(0, 900), occurrences: 1});
    }
  }
  return [...found.values()].slice(0, 80);
}

function extractFontFaces(cssFiles) {
  const faces = [];
  for (const {file, text} of cssFiles) {
    for (const match of text.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
      const body = match[1];
      const read = (property) => (new RegExp(`${property}\\s*:\\s*([^;]+)`, 'i').exec(body) || [])[1]?.trim() || null;
      faces.push({
        family: read('font-family')?.replace(/["']/g, '') || null,
        weight: read('font-weight'), style: read('font-style'), display: read('font-display'),
        sources: [...body.matchAll(/url\(\s*['"]?([^'")]+)/g)].map((source) => source[1]).slice(0, 4),
        file,
      });
    }
  }
  return faces.slice(0, 60);
}

function extractHoverRules(css) {
  return [...css.matchAll(/([^{}]{1,300}:(?:hover|focus-visible)[^{}]{0,200})\{([^{}]{0,400})\}/g)]
    .slice(0, 30)
    .map((match) => ({selector: match[1].trim().slice(-200), declarations: match[2].trim().slice(0, 240)}));
}

function summarizeTokens(corpus) {
  const css = joinTexts(corpus.css);
  const declared = new Map();
  for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;}{]+)/g)) {
    const record = declared.get(match[1]) || {name: match[1], values: new Set(), count: 0};
    record.count++;
    if (record.values.size < 4) record.values.add(match[2].trim());
    declared.set(match[1], record);
  }
  return {
    customProperties: [...declared.values()].sort((first, second) => second.count - first.count).slice(0, 200)
      .map((record) => ({name: record.name, values: [...record.values], count: record.count})),
    runtimeRootProperties: corpus.runtime?.afterScroll?.customProperties || corpus.runtime?.atLoad?.customProperties || {},
    colors: rankMatches(css, /(#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\))/gi, 40,
      (value) => value.toLowerCase().replace(/\s+/g, ' ')),
    radii: declarationValues(css, 'border-radius', 12),
    shadows: declarationValues(css, 'box-shadow', 12),
    spacing: declarationValues(css, 'padding|margin|gap|row-gap|column-gap', 24),
    fluidValues: rankMatches(css, /(clamp\([^;{}]{3,120}\))/g, 16),
  };
}

function summarizeTypography(corpus) {
  const css = joinTexts(corpus.css);
  return {
    fontFaces: extractFontFaces(corpus.css),
    families: declarationValues(css, 'font-family', 12),
    sizes: declarationValues(css, 'font-size', 24),
    lineHeights: declarationValues(css, 'line-height', 12),
    letterSpacing: declarationValues(css, 'letter-spacing', 12),
    weights: declarationValues(css, 'font-weight', 10),
    runtimeFonts: corpus.runtime?.atLoad?.fonts || [],
  };
}

function summarizeLayout(corpus) {
  const css = joinTexts(corpus.css);
  return {
    mediaQueries: rankMatches(css, /@media\s*([^{]{1,160})\{/g, 30, (value) => value.trim().replace(/\s+/g, ' ')),
    containerQueries: rankMatches(css, /@container\s*([^{]{1,160})\{/g, 12, (value) => value.trim()),
    gridTemplates: declarationValues(css, 'grid-template-columns', 12),
    maxWidths: declarationValues(css, 'max-width', 12),
    display: declarationValues(css, 'display', 8),
  };
}

function summarizeMotion(corpus) {
  const css = joinTexts(corpus.css);
  return {
    keyframes: extractKeyframes(corpus.css),
    transitions: declarationValues(css, 'transition', 24),
    animations: declarationValues(css, 'animation', 24),
    easings: rankMatches(css, /(cubic-bezier\([^)]*\)|linear\([^)]{3,400}\)|steps\([^)]*\)|ease-in-out|ease-out|ease-in)/g, 20,
      (value) => value.replace(/\s+/g, '')),
    durations: rankMatches(css, /(?:transition|animation)(?:-duration)?\s*:[^;}]*?\b(\d*\.?\d+m?s)\b/g, 16),
    scrollDriven: {
      animationTimeline: countPattern(css, /animation-timeline\s*:/g),
      scrollTimeline: countPattern(css, /scroll-timeline/g),
      viewTimeline: countPattern(css, /view-timeline/g),
      viewFunction: countPattern(css, /\bview\(\s*\)/g),
      scrollFunction: countPattern(css, /\bscroll\(\s*[a-z]*\s*\)/g),
    },
    viewTransitions: countPattern(css, /view-transition-name|@view-transition/g),
    startingStyle: countPattern(css, /@starting-style/g),
    reducedMotionQueries: countPattern(css, /prefers-reduced-motion/g),
    runtimeAnimations: (corpus.runtime?.atLoad?.animations || []).slice(0, 60),
  };
}

function summarizeInteraction(corpus) {
  const css = joinTexts(corpus.css);
  return {
    hover: countPattern(css, /:hover/g),
    focusVisible: countPattern(css, /:focus-visible/g),
    focusWithin: countPattern(css, /:focus-within/g),
    active: countPattern(css, /:active/g),
    has: countPattern(css, /:has\(/g),
    cursorNone: countPattern(css, /cursor\s*:\s*none/g),
    cursors: declarationValues(css, 'cursor', 8),
    sampleRules: extractHoverRules(css),
  };
}

const VISUAL_EFFECTS = Object.freeze([
  ['backdropFilter', /backdrop-filter\s*:\s*([^;}]+)/g],
  ['filter', /(?:^|[;{\s])filter\s*:\s*([^;}]+)/g],
  ['mixBlendMode', /mix-blend-mode\s*:\s*([^;}]+)/g],
  ['clipPath', /clip-path\s*:\s*([^;}]+)/g],
  ['mask', /(?:-webkit-)?mask(?:-image)?\s*:\s*([^;}]+)/g],
  ['preserve3d', /transform-style\s*:\s*(preserve-3d)/g],
  ['perspective', /(?:^|[;{\s])perspective\s*:\s*([^;}]+)/g],
  ['willChange', /will-change\s*:\s*([^;}]+)/g],
  ['sticky', /position\s*:\s*(sticky)/g],
  ['scrollSnap', /scroll-snap-type\s*:\s*([^;}]+)/g],
  ['gradients', /((?:repeating-)?(?:linear|radial|conic)-gradient\([^;{}]{3,240}\))/g],
  ['textClip', /background-clip\s*:\s*(text)/g],
  ['textStroke', /-webkit-text-stroke\s*:\s*([^;}]+)/g],
]);

function summarizeEffects(corpus) {
  const css = joinTexts(corpus.css);
  return Object.fromEntries(VISUAL_EFFECTS.map(([name, pattern]) => {
    const samples = rankMatches(css, pattern, 6, (value) => value.trim().slice(0, 200));
    return [name, {count: countPattern(css, pattern), samples}];
  }));
}

/** Libraries worth knowing about to reproduce a site, with how to recognize them. */
const LIBRARY_SIGNATURES = Object.freeze([
  {name: 'GSAP', category: 'motion', patterns: [/\bgsap\b/i, /GreenSock/], versions: [/gsap@(\d+\.\d+\.\d+)/i, /GSAP\s+(\d+\.\d+\.\d+)/]},
  {name: 'GSAP ScrollTrigger', category: 'scroll', patterns: [/ScrollTrigger/]},
  {name: 'GSAP ScrollSmoother', category: 'scroll', patterns: [/ScrollSmoother\.create\(/, /new\s+[\w$.]*ScrollSmoother\(/]},
  {name: 'GSAP SplitText', category: 'text', patterns: [/new\s+[\w$.]*SplitText\(/, /SplitText\.create\(/]},
  {name: 'Three.js', category: '3d', patterns: [/WebGLRenderer/, /three\.module/, /__THREE__/], versions: [/REVISION\s*=\s*["'](\d+)/, /three@0\.(\d+)/]},
  {name: 'React Three Fiber', category: '3d', patterns: [/@react-three\/fiber/, /react-three-fiber/]},
  {name: 'OGL', category: '3d', patterns: [/["']ogl["']/, /\/ogl@/]},
  {name: 'PixiJS', category: '2d-webgl', patterns: [/pixi\.js/i, /\bPIXI\./]},
  {name: 'Babylon.js', category: '3d', patterns: [/babylonjs/i, /\bBABYLON\./]},
  {name: 'Spline', category: '3d', patterns: [/@splinetool/, /\.splinecode/]},
  {name: 'Rive', category: 'animation-player', patterns: [/@rive-app/, /\.riv["'?]/]},
  {name: 'Lottie', category: 'animation-player', patterns: [/lottie/i, /bodymovin/i]},
  {name: 'Lenis', category: 'scroll', patterns: [/new\s+[\w$.]*Lenis\(/, /["'](?:@studio-freight\/)?lenis["']/, /lenis@\d/i, /lenis-smooth/], versions: [/lenis@(\d+\.\d+\.\d+)/i]},
  {name: 'Locomotive Scroll', category: 'scroll', patterns: [/new\s+[\w$.]*LocomotiveScroll\(/, /from\s*["']locomotive-scroll["']/, /data-scroll-container/]},
  {name: 'Barba.js', category: 'page-transition', patterns: [/@barba\/core/, /barba\.init/, /data-barba/]},
  {name: 'Swup', category: 'page-transition', patterns: [/\bswup\b/i]},
  {name: 'Motion (Framer Motion)', category: 'motion', patterns: [/framer-motion/, /motion\.dev/, /data-framer-appear/]},
  {name: 'Framer site', category: 'builder', patterns: [/framerusercontent\.com/, /framer\.com\/m\//]},
  {name: 'Webflow interactions', category: 'builder', patterns: [/webflow\.(?:js|com)/i, /data-w-id/, /Webflow\.require/]},
  {name: 'anime.js', category: 'motion', patterns: [/animejs/i, /anime\.timeline/]},
  {name: 'Swiper', category: 'carousel', patterns: [/swiper/i]},
  {name: 'Splide', category: 'carousel', patterns: [/splide/i]},
  {name: 'Embla Carousel', category: 'carousel', patterns: [/embla/i]},
  {name: 'Splitting or SplitType', category: 'text', patterns: [/Splitting\(/, /split-type/, /SplitType/]},
  {name: 'AOS', category: 'scroll', patterns: [/data-aos=/, /aos\.(?:js|css)/]},
  {name: 'Matter.js', category: 'physics', patterns: [/matter-js/, /Matter\.Engine/]},
  {name: 'p5.js', category: 'creative-coding', patterns: [/p5\.min\.js/, /new p5\(/]},
  {name: 'Next.js', category: 'framework', patterns: [/__NEXT_DATA__/, /\/_next\/static/]},
  {name: 'Nuxt', category: 'framework', patterns: [/__NUXT__/, /\/_nuxt\//]},
  {name: 'Astro', category: 'framework', patterns: [/astro-island/, /\/_astro\//]},
  {name: 'SvelteKit', category: 'framework', patterns: [/__sveltekit/, /\/_app\/immutable/]},
  {name: 'Tailwind CSS', category: 'styling', patterns: [/--tw-[a-z-]+\s*:/, /tailwindcss/]},
  {name: 'jQuery', category: 'dom', patterns: [/jquery/i]},
]);

function findEvidence(sources, pattern) {
  for (const source of sources) {
    const match = pattern.exec(source.text);
    if (!match) continue;
    return {file: source.file, snippet: source.text.slice(Math.max(0, match.index - 60), match.index + 80).replace(/\s+/g, ' ')};
  }
  return null;
}

function findVersion(sources, signature) {
  for (const pattern of signature.versions || []) {
    for (const source of sources) {
      const match = pattern.exec(source.text);
      if (match) return match[1];
    }
  }
  return null;
}

/**
 * The parts of an HTML document that are code: inline scripts, script and link
 * tags, and data attributes. Visible text is left out, so a page that merely
 * links to a library is not reported as running it.
 */
function codeOfHtml(text) {
  const scripts = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[0]);
  const links = [...text.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0]);
  const dataAttributes = [...text.matchAll(/\sdata-[\w-]+(?:=(?:"[^"]*"|'[^']*'))?/g)].map((match) => match[0]);
  return [...scripts, ...links, ...dataAttributes].join('\n');
}

function detectLibraries(corpus) {
  const urlList = {file: 'asset URLs', text: corpus.assets.map((entry) => entry.url).join('\n')};
  const globals = {file: 'runtime globals', text: (corpus.runtime?.atLoad?.globals || []).join(' ')};
  const htmlCode = corpus.html.map((document) => ({file: document.file, text: codeOfHtml(document.text)}));
  const sources = [urlList, globals, ...htmlCode, ...corpus.scripts, ...corpus.css];
  const runtimeVersions = corpus.runtime?.atLoad?.versions || {};
  return LIBRARY_SIGNATURES.map((signature) => {
    const evidence = signature.patterns.map((pattern) => findEvidence(sources, pattern)).find(Boolean);
    if (!evidence) return null;
    const runtimeVersion = runtimeVersions[signature.name.toLowerCase().split(' ')[0].replace('.js', '')];
    return {name: signature.name, category: signature.category, version: runtimeVersion || findVersion(sources, signature), evidence};
  }).filter(Boolean);
}

/** Calls that set an effect up. Reading the code around them is the reverse engineering. */
const ENTRY_POINT_PATTERNS = Object.freeze([
  ['gsap timeline or tween', /\bgsap\.(?:timeline|to|from|fromTo|set)\(/g],
  ['ScrollTrigger', /ScrollTrigger\.create\(|scrollTrigger\s*:\s*\{/g],
  ['Three.js renderer', /new\s+[\w$.]*WebGLRenderer\(/g],
  ['shader material', /new\s+[\w$.]*(?:ShaderMaterial|RawShaderMaterial)\(/g],
  ['requestAnimationFrame loop', /requestAnimationFrame\(/g],
  ['Lenis', /new\s+[\w$.]*Lenis\(/g],
  ['Lottie', /loadAnimation\(/g],
  ['IntersectionObserver', /new\s+IntersectionObserver\(/g],
  ['Web Animations API', /\.animate\(\s*\[/g],
  ['pointer tracking', /addEventListener\(\s*["'](?:mousemove|pointermove)["']/g],
  ['scroll listener', /addEventListener\(\s*["']scroll["']/g],
  ['Swiper', /new\s+[\w$.]*Swiper\(/g],
  ['matchMedia', /matchMedia\(/g],
]);

function lineNumberAt(text, index) {
  let line = 1;
  for (let position = text.indexOf('\n'); position !== -1 && position < index; position = text.indexOf('\n', position + 1)) line++;
  return line;
}

function findEntryPoints(corpus) {
  const sources = [...corpus.scripts, ...corpus.html];
  const found = [];
  for (const [label, pattern] of ENTRY_POINT_PATTERNS) {
    for (const source of sources) {
      for (const match of source.text.matchAll(pattern)) {
        if (found.filter((entry) => entry.label === label).length >= 6) break;
        found.push({
          label, file: source.file, line: lineNumberAt(source.text, match.index),
          snippet: source.text.slice(Math.max(0, match.index - 80), match.index + 220).replace(/\s+/g, ' '),
        });
      }
    }
  }
  return found;
}

function readQuotedLiteral(text, index) {
  const start = Math.max(text.lastIndexOf('`', index), text.lastIndexOf('"', index), text.lastIndexOf("'", index));
  if (start < 0 || index - start > 30000) return null;
  const quote = text[start];
  for (let end = index; end < text.length && end - start < 40000; end++) {
    if (text[end] === quote && text[end - 1] !== '\\') return text.slice(start + 1, end).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  }
  return null;
}

function classifyShader(source) {
  if (/gl_Position/.test(source)) return 'vertex';
  if (/gl_FragColor|gl_FragData|out\s+vec4/.test(source)) return 'fragment';
  return 'unknown';
}

/** Pulls GLSL out of shader files and out of string literals in scripts. */
function extractShaders(corpus, captureDirectory) {
  const candidates = corpus.shaders.map((entry) => ({file: entry.file, source: entry.text}));
  for (const script of corpus.scripts) {
    for (let index = script.text.indexOf('void main'); index !== -1 && candidates.length < MAX_SHADERS * 3; index = script.text.indexOf('void main', index + 9)) {
      const source = readQuotedLiteral(script.text, index);
      if (source && /gl_|precision\s+\w+p\s+float|uniform\s/.test(source)) candidates.push({file: script.file, source});
    }
  }
  const isLibraryChunk = (candidate) => /#include\s*</.test(candidate.source);
  const ranked = [...candidates.filter((candidate) => !isLibraryChunk(candidate)), ...candidates.filter(isLibraryChunk)];
  const unique = [...new Map(ranked.map((candidate) => [candidate.source, candidate])).values()].slice(0, MAX_SHADERS);
  const directory = path.join(captureDirectory, 'shaders');
  if (unique.length) fs.mkdirSync(directory, {recursive: true});
  return unique.map((candidate, index) => {
    const stage = classifyShader(candidate.source);
    const extracted = `shaders/${String(index).padStart(2, '0')}-${stage}.glsl`;
    fs.writeFileSync(path.join(captureDirectory, extracted), candidate.source);
    return {
      extracted, stage, from: candidate.file,
      uniforms: [...new Set([...candidate.source.matchAll(/uniform\s+\w+\s+(\w+)/g)].map((match) => match[1]))],
    };
  });
}

/** Writes the original sources a source map embeds, which are the most readable form of the code. */
function extractMappedSources(corpus, captureDirectory) {
  const written = [];
  const maps = [];
  for (const entry of corpus.sourceMaps) {
    let map = null;
    try {
      map = JSON.parse(entry.text);
    } catch {
      continue;
    }
    const sources = Array.isArray(map.sources) ? map.sources : [];
    const contents = Array.isArray(map.sourcesContent) ? map.sourcesContent : [];
    maps.push({file: entry.file, sources: sources.length, embedsContent: contents.some(Boolean)});
    sources.forEach((sourceName, index) => {
      if (!contents[index] || written.length >= MAX_SOURCE_FILES || /node_modules/.test(sourceName)) return;
      const safeName = String(sourceName).replace(/^[a-z]+:\/\/\/?/i, '').split('/').filter((part) => part && part !== '..' && part !== '.').map(toSafeSlug).join('/');
      const target = resolveWithin(captureDirectory, path.join('sources', safeName || `source-${index}`));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, contents[index]);
      written.push(path.relative(captureDirectory, target));
    });
  }
  return {maps, extracted: written.length, files: written.slice(0, 80)};
}

function isLottie(text) {
  return /"layers"\s*:/.test(text) && /"(?:fr|ip|op)"\s*:/.test(text);
}

function summarizeMedia(corpus) {
  const byKind = (kind) => corpus.assets.filter((entry) => entry.kind === kind);
  const extensionCounts = (entries) => rankMatches(entries.map((entry) => entry.path).join('\n'), /\.([a-z0-9]{2,5})$/gim, 10, (value) => value.toLowerCase());
  return {
    images: {count: byKind('image').length, formats: extensionCounts(byKind('image'))},
    videos: byKind('video').map((entry) => entry.path).slice(0, 10),
    models: byKind('model').map((entry) => entry.path).slice(0, 20),
    fonts: byKind('font').map((entry) => entry.path).slice(0, 30),
    lottie: corpus.json.filter((entry) => isLottie(entry.text)).map((entry) => entry.file).slice(0, 20),
    largest: [...corpus.assets].sort((first, second) => second.bytes - first.bytes).slice(0, 10)
      .map((entry) => ({path: entry.path, kind: entry.kind, bytes: entry.bytes})),
    runtimeVideos: corpus.runtime?.atLoad?.videos || [],
    canvases: corpus.runtime?.atLoad?.canvases || [],
  };
}

function classTokenLines(html) {
  return [...html.matchAll(/class="([^"]+)"/g)].map((match) => match[1].trim().split(/\s+/).join('\n')).join('\n');
}

function summarizeDocument(corpus) {
  const html = joinTexts(corpus.html.slice(0, 1));
  const tagCount = (tag) => countPattern(html, new RegExp(`<${tag}[\\s>]`, 'gi'));
  return {
    tags: Object.fromEntries(['section', 'header', 'nav', 'main', 'footer', 'canvas', 'video', 'svg', 'picture', 'iframe', 'h1', 'h2', 'button', 'a']
      .map((tag) => [tag, tagCount(tag)])),
    dataAttributes: rankMatches(html, /\s(data-[\w-]+)=/g, 40),
    classTokens: rankMatches(classTokenLines(html), /^(\S+)$/gm, 40),
    positioned: corpus.runtime?.atLoad?.positioned || [],
    body: corpus.runtime?.atLoad?.document?.body || null,
  };
}

const hasLibrary = (analysis, ...names) => analysis.libraries.some((library) => names.includes(library.name));
const hasCategory = (analysis, ...categories) => analysis.libraries.some((library) => categories.includes(library.category));
const keyframeNamed = (analysis, pattern) => analysis.motion.keyframes.filter((keyframe) => pattern.test(keyframe.name)).map((keyframe) => keyframe.name);
const shaderUniform = (analysis, pattern) => analysis.shaders.filter((shader) => shader.uniforms.some((uniform) => pattern.test(uniform)));

/** Effects a reproduction must account for, inferred from the signals above. Each is a lead, not a verdict. */
const EFFECT_RULES = Object.freeze([
  {effect: 'Smooth inertial scroll', when: (a) => hasLibrary(a, 'Lenis', 'Locomotive Scroll', 'GSAP ScrollSmoother'), evidence: () => 'smooth-scroll library detected'},
  {effect: 'Scroll-triggered timelines, pinning or scrubbing', when: (a) => hasLibrary(a, 'GSAP ScrollTrigger'), evidence: (a) => `${a.entryPoints.filter((entry) => entry.label === 'ScrollTrigger').length} ScrollTrigger setups`},
  {effect: 'CSS scroll-driven animation', when: (a) => Object.values(a.motion.scrollDriven).some(Boolean), evidence: (a) => JSON.stringify(a.motion.scrollDriven)},
  {effect: 'WebGL scene or shader surface', when: (a) => a.shaders.length > 0 || hasCategory(a, '3d', '2d-webgl'), evidence: (a) => `${a.shaders.length} shaders, ${a.media.canvases.length} canvases`},
  {effect: 'Pointer-reactive shader', when: (a) => shaderUniform(a, /mouse|pointer|cursor/i).length > 0, evidence: (a) => shaderUniform(a, /mouse|pointer|cursor/i).map((shader) => shader.extracted).join(', ')},
  {effect: 'Time-animated shader', when: (a) => shaderUniform(a, /time/i).length > 0, evidence: (a) => shaderUniform(a, /time/i).map((shader) => shader.extracted).join(', ')},
  {effect: 'Per-character, word or line text reveal', when: (a) => hasCategory(a, 'text') || keyframeNamed(a, /char|letter|word|line|split|reveal/i).length > 0, evidence: (a) => keyframeNamed(a, /char|letter|word|line|split|reveal/i).join(', ') || 'text-splitting library'},
  {effect: 'Marquee or ticker', when: (a) => keyframeNamed(a, /marquee|ticker|loop|scroll-x|slide/i).length > 0, evidence: (a) => keyframeNamed(a, /marquee|ticker|loop|scroll-x|slide/i).join(', ')},
  {effect: 'Custom cursor', when: (a) => a.interaction.cursorNone > 0, evidence: () => 'cursor: none declared'},
  {effect: 'Backdrop blur surfaces', when: (a) => a.effects.backdropFilter.count > 0, evidence: (a) => a.effects.backdropFilter.samples.map((sample) => sample.value).join(' | ')},
  {effect: 'Blend-mode layering', when: (a) => a.effects.mixBlendMode.count > 0, evidence: (a) => a.effects.mixBlendMode.samples.map((sample) => sample.value).join(' | ')},
  {effect: 'Clip-path or mask reveals', when: (a) => a.effects.clipPath.count + a.effects.mask.count > 0, evidence: (a) => [...a.effects.clipPath.samples, ...a.effects.mask.samples].slice(0, 3).map((sample) => sample.value).join(' | ')},
  {effect: '3D transforms with perspective', when: (a) => a.effects.preserve3d.count + a.effects.perspective.count > 0, evidence: () => 'preserve-3d or perspective declared'},
  {effect: 'Sticky sections', when: (a) => a.effects.sticky.count > 0, evidence: (a) => `${a.effects.sticky.count} sticky declarations`},
  {effect: 'Scroll snapping', when: (a) => a.effects.scrollSnap.count > 0, evidence: (a) => a.effects.scrollSnap.samples.map((sample) => sample.value).join(' | ')},
  {effect: 'Background or hero video', when: (a) => a.media.videos.length + a.media.runtimeVideos.length > 0, evidence: (a) => [...a.media.videos, ...a.media.runtimeVideos.map((video) => video.src)].slice(0, 3).join(', ')},
  {effect: 'Vector animation player', when: (a) => hasCategory(a, 'animation-player') || a.media.lottie.length > 0, evidence: (a) => a.media.lottie.join(', ') || 'Lottie or Rive runtime'},
  {effect: 'Page transitions', when: (a) => hasCategory(a, 'page-transition') || a.motion.viewTransitions > 0, evidence: () => 'transition library or view-transition rules'},
  {effect: 'Entry animation with @starting-style', when: (a) => a.motion.startingStyle > 0, evidence: (a) => `${a.motion.startingStyle} @starting-style blocks`},
  {effect: 'Fluid type and spacing', when: (a) => a.tokens.fluidValues.length > 0, evidence: (a) => a.tokens.fluidValues.slice(0, 3).map((value) => value.value).join(' | ')},
]);

function inferEffects(analysis) {
  return EFFECT_RULES.filter((rule) => rule.when(analysis)).map((rule) => ({effect: rule.effect, evidence: rule.evidence(analysis)}));
}

/**
 * Analyzes a capture and writes `analysis.json` beside it.
 *
 * @param {object} options
 * @param {string} options.project Absolute path of the project holding `.zanker/references/<id>/`.
 * @param {string} options.id Capture id printed by `capture-reference.sh`.
 * @returns {object} Summary; the full analysis is `analysis.json`.
 */
export function analyzeReference({project, id}) {
  if (!id) throw new Error('--id required');
  const captureDirectory = resolveWithin(path.resolve(project), path.join('.zanker', 'references', toSafeSlug(id)));
  const manifestPath = path.join(captureDirectory, 'capture.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`No capture at ${captureDirectory}; run capture-reference.sh first`);
  const manifest = readJsonFile(manifestPath);
  const corpus = loadCorpus(captureDirectory, manifest);
  const analysis = {
    id: manifest.id,
    url: manifest.finalUrl,
    collectors: manifest.collectors,
    tokens: summarizeTokens(corpus),
    typography: summarizeTypography(corpus),
    layout: summarizeLayout(corpus),
    motion: summarizeMotion(corpus),
    interaction: summarizeInteraction(corpus),
    effects: summarizeEffects(corpus),
    libraries: detectLibraries(corpus),
    entryPoints: findEntryPoints(corpus),
    shaders: extractShaders(corpus, captureDirectory),
    sourceMaps: extractMappedSources(corpus, captureDirectory),
    media: summarizeMedia(corpus),
    document: summarizeDocument(corpus),
  };
  analysis.effectCandidates = inferEffects(analysis);
  writeJsonFile(path.join(captureDirectory, 'analysis.json'), analysis);
  return {
    id: analysis.id,
    analysis: path.join(captureDirectory, 'analysis.json'),
    libraries: analysis.libraries.map((library) => `${library.name}${library.version ? ` ${library.version}` : ''}`),
    effectCandidates: analysis.effectCandidates,
    entryPoints: analysis.entryPoints.length,
    keyframes: analysis.motion.keyframes.length,
    shaders: analysis.shaders.map((shader) => shader.extracted),
    mappedSources: analysis.sourceMaps.extracted,
    customProperties: analysis.tokens.customProperties.length,
    fontFaces: analysis.typography.fontFaces.length,
    next: 'Read analysis.json, then the files and lines in entryPoints, sources/ and shaders/ before rebuilding each effect.',
  };
}
