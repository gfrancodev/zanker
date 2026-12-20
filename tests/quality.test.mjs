import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {auditQuality} from '../src/quality-audit.mjs';
import {scanForSlop} from '../src/slop-scan.mjs';
import {searchPatterns} from '../src/pattern-catalog.mjs';
import {recordDemo} from '../src/demo-recorder.mjs';

const noBrowser = async () => null;

function temporaryProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'zanker-quality-'));
}

function write(project, relative, content) {
  const target = path.join(project, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, content);
}

const POOR_PAGE = `<html><head><title>Hi</title><script src="/app.js"></script>
<meta name="viewport" content="width=device-width, user-scalable=no"></head>
<body><h1>One</h1><h3>Skipped</h3><img src="/a.png"><button><svg></svg></button>
<input name="email"><a href="/x">click here</a><div onclick="go()">Go</div><span id="dup"></span><span id="dup"></span></body></html>`;

const GOOD_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Ledger for small studios</title>
<meta name="description" content="Track invoices, expenses and taxes for a small design studio in one quiet place.">
<link rel="canonical" href="https://ledger.test/"><link rel="icon" href="/icon.svg">
<meta property="og:title" content="Ledger"><meta property="og:description" content="Studio accounting"><meta property="og:image" content="/og.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Ledger"}</script>
<script src="/app.js" defer></script></head>
<body><main><h1>Ledger</h1><h2>Invoices</h2><img src="/a.webp" alt="Invoice list" width="800" height="600">
<label for="email">Email</label><input id="email" name="email"><button>Start</button><a href="/pricing">See pricing</a></main></body></html>`;

test('quality audit flags SEO, accessibility, best-practice and performance defects statically', async () => {
  const project = temporaryProject();
  try {
    write(project, 'poor.html', POOR_PAGE);
    write(project, 'good.html', GOOD_PAGE);
    const poor = await auditQuality({project, file: 'poor.html', name: 'poor', loadChromium: noBrowser});
    const failed = new Set(poor.failedChecks.map((check) => check.id));
    for (const id of ['seo-title', 'seo-meta-description', 'a11y-html-lang', 'a11y-image-alt', 'a11y-control-label', 'a11y-button-name',
      'a11y-zoom-allowed', 'a11y-heading-order', 'a11y-duplicate-id', 'a11y-clickable-non-control', 'seo-descriptive-links',
      'bp-doctype', 'perf-render-blocking-scripts', 'perf-image-dimensions']) {
      assert.ok(failed.has(id), `expected ${id} to fail`);
    }
    const good = await auditQuality({project, file: 'good.html', name: 'good', loadChromium: noBrowser});
    assert.deepEqual(good.failedChecks.map((check) => check.id), []);
    for (const category of ['seo', 'accessibility', 'best-practices', 'performance']) assert.equal(good.staticScores[category].score, 100);
    assert.ok(poor.staticScores.accessibility.score < 60);
    assert.ok(fs.existsSync(poor.report));
  } finally {
    fs.rmSync(project, {recursive: true, force: true});
  }
});

test('quality audit over a URL reports honestly when no runtime engine exists', async () => {
  const project = temporaryProject();
  const server = http.createServer((request, response) => {
    response.writeHead(200, {'content-type': 'text/html'});
    response.end(GOOD_PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const report = await auditQuality({project, url: `http://127.0.0.1:${server.address().port}/`, lighthouse: false, loadChromium: noBrowser});
    assert.equal(report.runtime.engine, 'none');
    assert.ok(report.limitations.some((line) => /Neither Lighthouse nor Playwright/.test(line)));
    assert.deepEqual(report.formFactors, ['mobile', 'desktop']);
    await assert.rejects(auditQuality({project, file: 'x.html', formFactors: 'watch'}), /Unknown form factor/);
  } finally {
    server.close();
    fs.rmSync(project, {recursive: true, force: true});
  }
});

test('slop scan finds generated-looking patterns with file and line, and skips clean code', () => {
  const project = temporaryProject();
  try {
    write(project, 'src/Hero.tsx', `export function Hero() {
  return <section className="bg-gradient-to-r from-purple-600 to-indigo-500">
    <p className="uppercase tracking-widest text-xs">New</p>
    <h1 className="bg-clip-text text-transparent">Unleash the power of AI ✨</h1>
    <div className="absolute rounded-full blur-3xl" />
    <div onClick={() => go()} className="transition-all outline-none">Go</div>
  </section>;
}`);
    write(project, 'src/styles.css', `body{font-family: "Inter", sans-serif}\n.card{animation: fade 1s}\n@keyframes fade{from{opacity:0}}`);
    write(project, 'src/Clean.tsx', 'export const Clean = () => <button className="focus-visible:ring-2">Save invoice</button>;');
    write(project, 'node_modules/lib/index.js', 'const x = "from-purple-500 to-indigo-500";');
    const report = scanForSlop({project, name: 'scan'});
    const rules = new Set(report.findings.map((finding) => finding.rule));
    for (const id of ['ZS-COLOR-PURPLE-GRADIENT', 'ZS-TYPE-EYEBROW-LABEL', 'ZS-TYPE-GRADIENT-TEXT', 'ZS-COPY-CLICHE', 'ZS-COPY-EMOJI-LABEL',
      'ZS-SURFACE-BLUR-BLOB', 'ZS-UX-CLICKABLE-DIV', 'ZS-UX-TRANSITION-ALL', 'ZS-UX-OUTLINE-REMOVED', 'ZS-TYPE-OVERUSED-FONT', 'ZS-UX-NO-REDUCED-MOTION']) {
      assert.ok(rules.has(id), `expected ${id}`);
    }
    assert.ok(report.findings.every((finding) => !finding.file.includes('node_modules')));
    assert.ok(report.findings.every((finding) => finding.file !== 'src/Clean.tsx'));
    const gradient = report.findings.find((finding) => finding.rule === 'ZS-COLOR-PURPLE-GRADIENT');
    assert.equal(gradient.file, 'src/Hero.tsx');
    assert.equal(gradient.line, 2);
    assert.ok(report.craftScore < 70);
    assert.match(String(report.external), /not run/);
    const clean = scanForSlop({project, path: 'src/Clean.tsx', name: 'clean'});
    assert.equal(clean.craftScore, 100);
  } finally {
    fs.rmSync(project, {recursive: true, force: true});
  }
});

test('pattern search returns ideas, sources and web queries for a component in Portuguese or English', () => {
  const portuguese = searchPatterns('menu de navegação');
  assert.equal(portuguese.results[0].component, 'navigation');
  const names = portuguese.results[0].ideas.map((idea) => idea.name);
  for (const idea of ['Morphing menu', 'Bouncy bar', 'Page drop', 'Push-down drawer']) assert.ok(names.includes(idea));
  assert.ok(portuguese.results[0].sources.some((source) => source.name === 'Navbar Gallery'));
  assert.ok(portuguese.results[0].webQueries.length >= 4);
  assert.equal(searchPatterns('pricing plans').results[0].component, 'pricing');
  assert.ok(searchPatterns('anything').allComponents.length >= 15);
});

test('demo recorder validates its inputs before launching a browser', async () => {
  const project = temporaryProject();
  try {
    write(project, 'demo.json', JSON.stringify([{action: 'click', selector: 'button'}, {action: 'teleport'}]));
    write(project, 'ok.json', JSON.stringify([{action: 'click', selector: 'button'}]));
    await assert.rejects(recordDemo({project, url: 'http://localhost:3000', steps: 'demo.json', loadChromium: noBrowser}), /Unknown step actions: teleport/);
    await assert.rejects(recordDemo({project, url: 'http://localhost:3000', steps: 'ok.json', frame: 'cinema'}), /--frame/);
    await assert.rejects(recordDemo({project, url: 'http://localhost:3000', steps: 'ok.json', loadChromium: noBrowser}), /Playwright is required/);
  } finally {
    fs.rmSync(project, {recursive: true, force: true});
  }
});
