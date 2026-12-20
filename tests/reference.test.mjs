import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {AssetStore, captureReference, discoverReferences} from '../src/reference-capture.mjs';
import {analyzeReference} from '../src/reference-analysis.mjs';
import {compareImages} from '../src/reference-compare.mjs';
import {decodePng, encodePng} from '../src/png.mjs';

const SITE = {
  '/': ['text/html', `<!doctype html><html lang="en"><head>
<link rel="stylesheet" href="/css/site.css"><script type="module" src="/js/app.js"></script>
<style>.hero{background:url(/img/hero.png)}</style></head>
<body><section class="hero" data-scroll-section><h1 class="title">Reference</h1></section>
<img src="/img/logo.png" srcset="/img/logo.png 1x, /img/logo@2x.png 2x" alt="Logo"></body></html>`],
  '/css/site.css': ['text/css', `@font-face{font-family:"Display";src:url(/fonts/display.woff2) format("woff2");font-weight:700;font-display:swap}
:root{--accent:#ff4f1f;--ease-out:cubic-bezier(.16,1,.3,1)}
.title{font-family:"Display",serif;font-size:clamp(2rem,6vw,7rem);transition:transform .6s var(--ease-out)}
.title:hover{transform:translateY(-4px)}
@keyframes marquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.ticker{animation:marquee 20s linear infinite;backdrop-filter:blur(12px)}
@media (min-width: 768px){.hero{min-height:100vh}}
/*# sourceMappingURL=site.css.map */`],
  '/css/site.css.map': ['application/json', JSON.stringify({version: 3, sources: ['src/site.css'], sourcesContent: ['.title { color: var(--accent); }'], mappings: ''})],
  '/js/app.js': ['text/javascript', `import "./chunk.js";
const fragment = \`precision highp float;
uniform float uTime;
uniform vec2 uMouse;
void main(){ gl_FragColor = vec4(uMouse, sin(uTime), 1.0); }\`;
gsap.timeline().to(".title", {y: 0});
ScrollTrigger.create({trigger: ".hero", pin: true});
window.addEventListener("pointermove", () => {});
const model = "/models/scene.glb";
//# sourceMappingURL=app.js.map`],
  '/js/chunk.js': ['text/javascript', 'export const chunk = 1;'],
  '/js/app.js.map': ['application/json', JSON.stringify({version: 3, sources: ['webpack:///src/effects/hero.js'], sourcesContent: ['export function hero() { return "original"; }'], mappings: ''})],
  '/fonts/display.woff2': ['font/woff2', 'wOF2-fake'],
  '/img/hero.png': ['image/png', 'png-hero'],
  '/img/logo.png': ['image/png', 'png-logo'],
  '/img/logo@2x.png': ['image/png', 'png-logo-2x'],
  '/models/scene.glb': ['model/gltf-binary', 'glTF-fake'],
};

function startSite() {
  const server = http.createServer((request, response) => {
    const file = SITE[new URL(request.url, 'http://localhost').pathname];
    if (!file) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {'content-type': file[0]});
    response.end(file[1]);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function temporaryProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'zanker-reference-'));
}

const noBrowser = async () => null;

test('reference discovery follows HTML, CSS, scripts and source maps', () => {
  const html = discoverReferences({kind: 'html', url: 'https://site.test/a/'}, SITE['/'][1], 'https://site.test/a/');
  assert.ok(html.includes('https://site.test/css/site.css'));
  assert.ok(html.includes('https://site.test/img/logo@2x.png'), 'srcset candidates are followed');
  assert.ok(html.includes('https://site.test/img/hero.png'), 'inline <style> url() is followed');
  const css = discoverReferences({kind: 'css', url: 'https://site.test/css/site.css'}, SITE['/css/site.css'][1], 'https://site.test/');
  assert.ok(css.includes('https://site.test/fonts/display.woff2'));
  assert.ok(css.includes('https://site.test/css/site.css.map'));
  const script = discoverReferences({kind: 'script', url: 'https://site.test/js/app.js'}, SITE['/js/app.js'][1], 'https://site.test/');
  assert.ok(script.includes('https://site.test/js/chunk.js'));
  assert.ok(script.includes('https://site.test/models/scene.glb'));
  assert.ok(script.includes('https://site.test/js/app.js.map'));
});

test('a capture refuses non-HTTP URLs and URLs with credentials', async () => {
  const project = temporaryProject();
  try {
    await assert.rejects(captureReference({project, url: 'file:///etc/passwd'}), /HTTP/);
    await assert.rejects(captureReference({project, url: 'https://user:secret@site.test/'}), /credentials/);
  } finally {
    fs.rmSync(project, {recursive: true, force: true});
  }
});

test('fetch capture downloads the page and every referenced static file, then analysis reverse engineers it', async () => {
  const server = await startSite();
  const project = temporaryProject();
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    const summary = await captureReference({project, url, engine: 'fetch', id: 'site', loadChromium: noBrowser});
    assert.deepEqual(summary.collectors, ['fetch']);
    const manifest = JSON.parse(fs.readFileSync(summary.manifest, 'utf8'));
    const paths = manifest.assets.map((entry) => entry.path);
    for (const expected of ['css/site.css', 'js/app.js', 'js/chunk.js', 'fonts/display.woff2', 'img/logo@2x.png', 'models/scene.glb', 'js/app.js.map']) {
      assert.ok(paths.some((file) => file.endsWith(expected)), `missing ${expected}`);
    }
    assert.ok(fs.existsSync(path.join(project, '.zanker/references/site/page.html')));
    await assert.rejects(captureReference({project, url, engine: 'fetch', id: 'site'}), /already exists/);

    const result = analyzeReference({project, id: 'site'});
    const analysis = JSON.parse(fs.readFileSync(result.analysis, 'utf8'));
    assert.ok(analysis.motion.keyframes.some((keyframe) => keyframe.name === 'marquee'));
    assert.ok(analysis.tokens.customProperties.some((property) => property.name === '--accent'));
    assert.equal(analysis.typography.fontFaces[0].family, 'Display');
    assert.ok(analysis.libraries.some((library) => library.name === 'GSAP ScrollTrigger'));
    assert.ok(analysis.entryPoints.some((entry) => entry.label === 'ScrollTrigger' && entry.line > 0));
    assert.equal(analysis.shaders.length, 1);
    assert.deepEqual(analysis.shaders[0].uniforms, ['uTime', 'uMouse']);
    assert.ok(fs.existsSync(path.join(project, '.zanker/references/site', analysis.shaders[0].extracted)));
    assert.equal(analysis.sourceMaps.extracted, 2, 'both source maps expose their original sources');
    const effects = analysis.effectCandidates.map((candidate) => candidate.effect);
    for (const effect of ['Marquee or ticker', 'Pointer-reactive shader', 'Backdrop blur surfaces', 'Fluid type and spacing']) {
      assert.ok(effects.includes(effect), `missing effect ${effect}`);
    }
  } finally {
    server.close();
    fs.rmSync(project, {recursive: true, force: true});
  }
});

test('auto capture runs wget when installed and completes what it missed', {skip: spawnSync('wget', ['--version'], {stdio: 'ignore'}).status !== 0}, async () => {
  const server = await startSite();
  const project = temporaryProject();
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    const summary = await captureReference({project, url, id: 'auto', loadChromium: noBrowser});
    assert.ok(summary.collectors.includes('wget'));
    assert.ok(summary.attempts.some((attempt) => attempt.startsWith('playwright: not available')));
    const manifest = JSON.parse(fs.readFileSync(summary.manifest, 'utf8'));
    const paths = manifest.assets.map((entry) => entry.path);
    assert.ok(paths.some((file) => file.endsWith('models/scene.glb')), 'the completion pass fetched an asset only a script names');
    assert.ok(paths.some((file) => file.endsWith('app.js.map')), 'the completion pass fetched source maps');
  } finally {
    server.close();
    fs.rmSync(project, {recursive: true, force: true});
  }
});

function solidImage(width, height, color) {
  const data = Buffer.alloc(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) data.set([...color, 255], pixel * 4);
  return {width, height, data};
}

test('a redirected page is stored once and found under the URL that was requested', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zanker-store-'));
  try {
    const store = new AssetStore(directory, {maxAssets: 10, maxAssetBytes: 1e6, maxTotalBytes: 1e7});
    const browserCopy = store.save('https://new.test/', Buffer.from('<!doctype html><p>browser</p>'), 'text/html', 'playwright');
    const fetchCopy = store.save('https://old.test/', Buffer.from('<!doctype html><p>fetch</p>'), 'text/html', 'fetch', 'https://new.test/');
    assert.equal(fetchCopy, browserCopy, 'the second download reuses the stored page');
    assert.equal(store.entries().length, 1);
    assert.equal(store.get('https://old.test/').source, 'playwright');
    assert.equal(store.alias('https://start.test/', 'https://new.test/'), browserCopy);
    assert.equal(store.alias('https://start.test/', 'https://missing.test/'), null, 'an unknown target aliases nothing');
    assert.equal(store.get('https://start.test/'), browserCopy, 'an existing alias is kept');
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
});

test('the PNG codec round-trips RGBA pixels', () => {
  const image = solidImage(5, 3, [10, 200, 30]);
  const decoded = decodePng(encodePng(image));
  assert.equal(decoded.width, 5);
  assert.equal(decoded.height, 3);
  assert.deepEqual([...decoded.data], [...image.data]);
});

test('comparison scores similarity, ranks the worst regions and writes a diff', async () => {
  const project = temporaryProject();
  try {
    const reference = solidImage(64, 64, [255, 255, 255]);
    const candidate = solidImage(64, 64, [255, 255, 255]);
    for (let row = 0; row < 16; row++) for (let column = 0; column < 64; column++) candidate.data.set([0, 0, 0, 255], (row * 64 + column) * 4);
    fs.writeFileSync(path.join(project, 'reference.png'), encodePng(reference));
    fs.writeFileSync(path.join(project, 'candidate.png'), encodePng(candidate));
    const report = await compareImages({project, reference: 'reference.png', candidate: 'candidate.png', name: 'hero'});
    assert.equal(report.mismatchRatio, 0.25);
    assert.equal(report.similarity, 0.75);
    assert.equal(report.worstRegions[0].y, 0);
    assert.ok(fs.existsSync(report.diff));
    const identical = await compareImages({project, reference: 'reference.png', candidate: 'reference.png', name: 'same'});
    assert.equal(identical.similarity, 1);
    await assert.rejects(compareImages({project, reference: 'reference.png', candidate: 'reference.png', threshold: 2}), /between 0 and 1/);
  } finally {
    fs.rmSync(project, {recursive: true, force: true});
  }
});
