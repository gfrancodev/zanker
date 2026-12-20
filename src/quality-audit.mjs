import fs from 'node:fs';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {resolveOptionalDependency, resolveWithin, toSafeSlug, writeJsonFile, dependencySearchRoots} from './common.mjs';
import {resolveChromium} from './browser.mjs';

/**
 * Audits a page for the four Lighthouse categories (accessibility, SEO,
 * performance, best practices) on mobile and desktop.
 *
 * Three layers, each used when it can run, never pretending to be another:
 *   1. static checks on the HTML, always, with no dependency;
 *   2. Lighthouse, when it resolves from the project, the plugin data folder or PATH;
 *   3. lab metrics measured with Playwright (LCP, CLS, TBT, FCP, weight, overflow,
 *      tap targets), when Lighthouse is absent and Playwright resolves.
 *
 * Execution flow, in the order this file defines it:
 *   1. HTML helpers         tags, attributes and text from raw HTML
 *   2. `STATIC_CHECKS`      one entry per rule, grouped by category
 *   3. `runLighthouse`      Lighthouse per form factor, summarized
 *   4. `measureLabMetrics`  Playwright lab metrics per form factor
 *   5. `auditQuality`       public API
 */

const FORM_FACTORS = Object.freeze({
  mobile: {viewport: {width: 390, height: 844}, deviceScaleFactor: 3, isMobile: true, hasTouch: true},
  desktop: {viewport: {width: 1440, height: 900}, deviceScaleFactor: 1, isMobile: false, hasTouch: false},
});

/** Lab thresholds for a "good" rating, from web.dev guidance. */
const LAB_THRESHOLDS = Object.freeze({lcp: 2500, cls: 0.1, tbt: 200, fcp: 1800});

const SEVERITY_WEIGHT = Object.freeze({high: 5, medium: 3, low: 1});

const LIGHTHOUSE_TIMEOUT_MS = 180000;

const GENERIC_LINK_TEXT = /^(click here|here|read more|learn more|more|saiba mais|leia mais|clique aqui|aqui|veja mais)$/i;

function attributesOf(text) {
  const attributes = {};
  for (const match of text.matchAll(/([\w:@.-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    attributes[match[1].toLowerCase()] = match[3] ?? match[4] ?? match[5] ?? '';
  }
  return attributes;
}

function openTags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))].map((match) => attributesOf(match[1]));
}

function pairedTags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)</${name}>`, 'gi'))]
    .map((match) => ({attributes: attributesOf(match[1]), text: textOf(match[2]), inner: match[2]}));
}

function textOf(fragment) {
  return fragment.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function headSection(html) {
  return (/<head\b[\s\S]*?<\/head>/i.exec(html) || [''])[0];
}

function metaContent(html, key) {
  const tag = openTags(html, 'meta').find((attributes) => attributes.name === key || attributes.property === key);
  return tag ? tag.content || '' : null;
}

/** An image fills a sized box (Next.js fill, object-fit covers) or declares its ratio. */
function reservesSpace(style) {
  return /aspect-ratio|position\s*:\s*absolute/.test(style) || (/(?:^|;)\s*width\s*:/.test(style) && /(?:^|;)\s*height\s*:/.test(style));
}

function hasAccessibleName(attributes, text) {
  return Boolean(text || attributes['aria-label'] || attributes['aria-labelledby'] || attributes.title);
}

function pass(detail = '') {
  return {passed: true, detail};
}

function fail(detail, items = []) {
  return {passed: false, detail, items: items.slice(0, 10)};
}

function judge(failures, detail) {
  return failures.length ? fail(`${failures.length} ${detail}`, failures) : pass();
}

function isLocal(url) {
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
}

/** Static checks. Each returns pass or fail with the offending items. */
const STATIC_CHECKS = Object.freeze([
  {id: 'seo-title', category: 'seo', severity: 'high', title: 'Document has a title of 10 to 60 characters', test: ({html}) => {
    const title = textOf((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || ['', ''])[1]);
    if (!title) return fail('missing <title>');
    return title.length >= 10 && title.length <= 60 ? pass(title) : fail(`title is ${title.length} characters: "${title}"`);
  }},
  {id: 'seo-meta-description', category: 'seo', severity: 'high', title: 'Meta description of 50 to 160 characters', test: ({html}) => {
    const description = metaContent(html, 'description');
    if (!description) return fail('missing meta description');
    return description.length >= 50 && description.length <= 160 ? pass() : fail(`description is ${description.length} characters`);
  }},
  {id: 'seo-canonical', category: 'seo', severity: 'medium', title: 'Canonical URL declared', test: ({html}) => (
    openTags(html, 'link').some((attributes) => /canonical/i.test(attributes.rel || '')) ? pass() : fail('no <link rel="canonical">'))},
  {id: 'seo-single-h1', category: 'seo', severity: 'medium', title: 'Exactly one h1', test: ({html}) => {
    const count = openTags(html, 'h1').length;
    return count === 1 ? pass() : fail(`${count} h1 elements`);
  }},
  {id: 'seo-indexable', category: 'seo', severity: 'high', title: 'Page is not blocked from indexing', test: ({html}) => (
    /noindex/i.test(metaContent(html, 'robots') || '') ? fail('meta robots contains noindex') : pass())},
  {id: 'seo-social-preview', category: 'seo', severity: 'low', title: 'Open Graph title, description and image', test: ({html}) => {
    const missing = ['og:title', 'og:description', 'og:image'].filter((key) => !metaContent(html, key));
    return judge(missing, 'Open Graph tags missing');
  }},
  {id: 'seo-structured-data', category: 'seo', severity: 'low', title: 'JSON-LD structured data parses', test: ({html}) => {
    const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
    if (!blocks.length) return fail('no JSON-LD structured data');
    const broken = blocks.filter((block) => {
      try {
        JSON.parse(block);
        return false;
      } catch {
        return true;
      }
    });
    return judge(broken.map((block) => block.slice(0, 80)), 'JSON-LD blocks do not parse');
  }},
  {id: 'seo-descriptive-links', category: 'seo', severity: 'low', title: 'Links have descriptive text', test: ({html}) => (
    judge(pairedTags(html, 'a').filter((link) => GENERIC_LINK_TEXT.test(link.text)).map((link) => link.text), 'links with generic text'))},
  {id: 'a11y-html-lang', category: 'accessibility', severity: 'high', title: 'html element has a lang', test: ({html}) => (
    (openTags(html, 'html')[0] || {}).lang ? pass() : fail('missing <html lang>'))},
  {id: 'a11y-image-alt', category: 'accessibility', severity: 'high', title: 'Images have an alt attribute', test: ({html}) => (
    judge(openTags(html, 'img').filter((attributes) => attributes.alt === undefined).map((attributes) => attributes.src || '(no src)'), 'images without alt'))},
  {id: 'a11y-control-label', category: 'accessibility', severity: 'high', title: 'Form controls have a label', test: ({html}) => {
    const labelled = new Set(openTags(html, 'label').map((attributes) => attributes.for).filter(Boolean));
    const wrapped = pairedTags(html, 'label').map((label) => label.inner).join('\n');
    const controls = [...openTags(html, 'input'), ...openTags(html, 'select'), ...openTags(html, 'textarea')]
      .filter((attributes) => !['hidden', 'submit', 'button', 'reset', 'image'].includes(attributes.type));
    const unlabelled = controls.filter((attributes) => !labelled.has(attributes.id) && !attributes['aria-label'] && !attributes['aria-labelledby']
      && !(attributes.id && wrapped.includes(`id="${attributes.id}"`)) && !(attributes.name && wrapped.includes(`name="${attributes.name}"`)));
    return judge(unlabelled.map((attributes) => attributes.name || attributes.id || attributes.type || 'control'), 'controls without a label');
  }},
  {id: 'a11y-button-name', category: 'accessibility', severity: 'high', title: 'Buttons have an accessible name', test: ({html}) => (
    judge(pairedTags(html, 'button').filter((button) => !hasAccessibleName(button.attributes, button.text)).map((button) => button.inner.slice(0, 60)), 'buttons without a name'))},
  {id: 'a11y-link-name', category: 'accessibility', severity: 'high', title: 'Links have an accessible name', test: ({html}) => (
    judge(pairedTags(html, 'a').filter((link) => !hasAccessibleName(link.attributes, link.text) && !/<img[^>]*alt=["'][^"']+/i.test(link.inner))
      .map((link) => link.attributes.href || '(no href)'), 'links without a name'))},
  {id: 'a11y-positive-tabindex', category: 'accessibility', severity: 'medium', title: 'No positive tabindex', test: ({html}) => (
    judge([...html.matchAll(/tabindex=["']?([1-9]\d*)/gi)].map((match) => `tabindex=${match[1]}`), 'positive tabindex values'))},
  {id: 'a11y-duplicate-id', category: 'accessibility', severity: 'medium', title: 'Element ids are unique', test: ({html}) => {
    const seen = new Map();
    for (const match of html.matchAll(/\sid=["']([^"']+)["']/g)) seen.set(match[1], (seen.get(match[1]) || 0) + 1);
    return judge([...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id), 'duplicated ids');
  }},
  {id: 'a11y-zoom-allowed', category: 'accessibility', severity: 'high', title: 'Viewport allows zoom', test: ({html}) => {
    const viewport = metaContent(html, 'viewport') || '';
    const maximum = Number((/maximum-scale\s*=\s*([\d.]+)/i.exec(viewport) || [])[1] || 5);
    return /user-scalable\s*=\s*(no|0)/i.test(viewport) || maximum < 2 ? fail(`viewport blocks zoom: ${viewport}`) : pass();
  }},
  {id: 'a11y-heading-order', category: 'accessibility', severity: 'medium', title: 'Heading levels do not skip', test: ({html}) => {
    const levels = [...html.matchAll(/<h([1-6])\b/gi)].map((match) => Number(match[1]));
    const skips = levels.slice(1).map((level, index) => [levels[index], level]).filter(([previous, level]) => level > previous + 1);
    return judge(skips.map(([previous, level]) => `h${previous} then h${level}`), 'skipped heading levels');
  }},
  {id: 'a11y-main-landmark', category: 'accessibility', severity: 'medium', title: 'Page has a main landmark', test: ({html}) => (
    /<main\b|role=["']main["']/i.test(html) ? pass() : fail('no <main> landmark'))},
  {id: 'a11y-clickable-non-control', category: 'accessibility', severity: 'medium', title: 'Click handlers sit on real controls', test: ({html}) => (
    judge([...html.matchAll(/<(div|span)\b(?=[^>]*\bonclick=)(?![^>]*\brole=)[^>]*>/gi)].map((match) => match[0].slice(0, 80)), 'clickable div or span without a role'))},
  {id: 'bp-doctype', category: 'best-practices', severity: 'medium', title: 'HTML5 doctype', test: ({html}) => (
    /^\s*<!doctype html>/i.test(html) ? pass() : fail('missing <!doctype html>'))},
  {id: 'bp-charset', category: 'best-practices', severity: 'medium', title: 'Charset declared early', test: ({html}) => (
    /<meta[^>]+charset=["']?utf-8/i.test(html.slice(0, 1024)) ? pass() : fail('no UTF-8 charset in the first 1024 bytes'))},
  {id: 'bp-https', category: 'best-practices', severity: 'high', title: 'Served over HTTPS', test: ({url}) => (
    !url || url.protocol === 'https:' || isLocal(url) ? pass() : fail(`served over ${url.protocol}`))},
  {id: 'bp-mixed-content', category: 'best-practices', severity: 'high', title: 'No insecure subresources', test: ({html, url}) => {
    if (!url || url.protocol !== 'https:') return pass('not an HTTPS page');
    return judge([...html.matchAll(/(?:src|href)=["'](http:\/\/[^"']+)/gi)].map((match) => match[1]).filter((href) => !/^http:\/\/(localhost|127\.)/.test(href)), 'insecure subresources');
  }},
  {id: 'bp-deprecated-html', category: 'best-practices', severity: 'medium', title: 'No deprecated elements or document.write', test: ({html}) => (
    judge([...html.matchAll(/<(font|center|marquee|blink)\b|document\.write\(/gi)].map((match) => match[0]), 'deprecated constructs'))},
  {id: 'bp-favicon', category: 'best-practices', severity: 'low', title: 'Favicon declared', test: ({html}) => (
    openTags(html, 'link').some((attributes) => /icon/i.test(attributes.rel || '')) ? pass() : fail('no <link rel="icon">'))},
  {id: 'mobile-viewport', category: 'best-practices', severity: 'high', title: 'Responsive viewport meta', test: ({html}) => (
    /width\s*=\s*device-width/i.test(metaContent(html, 'viewport') || '') ? pass() : fail('no width=device-width viewport'))},
  {id: 'perf-render-blocking-scripts', category: 'performance', severity: 'medium', title: 'Head scripts are async, deferred or modules', test: ({html}) => (
    judge(openTags(headSection(html), 'script').filter((attributes) => attributes.src && attributes.async === undefined && attributes.defer === undefined && attributes.type !== 'module')
      .map((attributes) => attributes.src), 'render-blocking scripts'))},
  {id: 'perf-image-dimensions', category: 'performance', severity: 'medium', title: 'Images reserve space (width and height)', test: ({html}) => (
    judge(openTags(html, 'img').filter((attributes) => !(attributes.width && attributes.height) && !reservesSpace(attributes.style || ''))
      .map((attributes) => attributes.src || '(no src)'), 'images without dimensions, a layout shift risk'))},
  {id: 'perf-lazy-images', category: 'performance', severity: 'low', title: 'Offscreen images load lazily', test: ({html}) => {
    const images = openTags(html, 'img');
    return images.length > 3 && !images.some((attributes) => attributes.loading === 'lazy') ? fail(`${images.length} images and none lazy`) : pass();
  }},
  {id: 'perf-preconnect', category: 'performance', severity: 'low', title: 'Third-party origins are preconnected', test: ({html, url}) => {
    if (!url) return pass('no page URL');
    const resourceUrls = [
      ...[...html.matchAll(/\ssrc=["'](https?:\/\/[^/"']+)/gi)].map((match) => match[1]),
      ...openTags(html, 'link').filter((attributes) => /stylesheet|preload|modulepreload/.test(attributes.rel || '')).map((attributes) => attributes.href || ''),
    ];
    const origins = new Set(resourceUrls.filter((href) => /^https?:\/\//.test(href)).map((href) => new URL(href).origin).filter((origin) => origin !== url.origin));
    const hinted = new Set(openTags(html, 'link').filter((attributes) => /preconnect|dns-prefetch/.test(attributes.rel || '')).map((attributes) => attributes.href));
    const missing = [...origins].filter((origin) => !hinted.has(origin));
    return missing.length >= 3 ? fail(`${missing.length} third-party origins without preconnect`, missing) : pass();
  }},
  {id: 'perf-html-weight', category: 'performance', severity: 'medium', title: 'HTML under 500 KB', test: ({html}) => (
    Buffer.byteLength(html) <= 500 * 1024 ? pass() : fail(`HTML is ${Math.round(Buffer.byteLength(html) / 1024)} KB`))},
  {id: 'perf-modern-images', category: 'performance', severity: 'low', title: 'Images use modern formats', test: ({html}) => {
    const sources = openTags(html, 'img').map((attributes) => attributes.src || '').filter(Boolean);
    const legacy = sources.filter((source) => /\.(png|jpe?g)(\?|$)/i.test(source));
    return legacy.length > sources.length / 2 && legacy.length > 2 ? fail(`${legacy.length} of ${sources.length} images are PNG or JPEG`, legacy) : pass();
  }},
  {id: 'perf-font-display', category: 'performance', severity: 'low', title: 'Inline @font-face sets font-display', test: ({html}) => (
    judge([...html.matchAll(/@font-face\s*\{([^}]*)\}/g)].filter((match) => !/font-display/.test(match[1])).map((match) => match[1].slice(0, 60)), 'font faces without font-display'))},
]);

function runStaticChecks(document) {
  return STATIC_CHECKS.map((check) => ({id: check.id, category: check.category, severity: check.severity, title: check.title, ...check.test(document)}));
}

function scoreCategories(results) {
  const categories = {};
  for (const result of results) {
    const bucket = categories[result.category] || {possible: 0, earned: 0, failed: []};
    bucket.possible += SEVERITY_WEIGHT[result.severity];
    if (result.passed) bucket.earned += SEVERITY_WEIGHT[result.severity];
    if (!result.passed) bucket.failed.push(result.id);
    categories[result.category] = bucket;
  }
  return Object.fromEntries(Object.entries(categories).map(([name, bucket]) => [name, {score: Math.round((bucket.earned / bucket.possible) * 100), failed: bucket.failed}]));
}

function lighthouseCommand(searchRoots) {
  const entry = resolveOptionalDependency('lighthouse/cli/index.js', searchRoots);
  if (entry) return [process.execPath, [entry]];
  const onPath = spawnSync('lighthouse', ['--version'], {stdio: 'ignore'});
  return onPath.status === 0 ? ['lighthouse', []] : null;
}

function runProcess(command, argumentList, timeoutMs, environment = process.env) {
  return new Promise((resolve) => {
    const child = spawn(command, argumentList, {stdio: ['ignore', 'ignore', 'pipe'], env: environment});
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-3000);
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

function summarizeLighthouse(report) {
  const failing = Object.values(report.audits || {})
    .filter((audit) => typeof audit.score === 'number' && audit.score < 0.9 && !['notApplicable', 'informative', 'manual'].includes(audit.scoreDisplayMode));
  return {
    scores: Object.fromEntries(Object.entries(report.categories || {}).map(([id, category]) => [id, Math.round((category.score ?? 0) * 100)])),
    failingAudits: failing.sort((first, second) => first.score - second.score).slice(0, 40)
      .map((audit) => ({id: audit.id, title: audit.title, score: audit.score, displayValue: audit.displayValue || null})),
  };
}

async function runLighthouse(command, url, formFactor, outputDirectory, environment) {
  const outputPath = path.join(outputDirectory, `lighthouse-${formFactor}.json`);
  const presetArguments = formFactor === 'desktop' ? ['--preset=desktop'] : [];
  const [binary, prefix] = command;
  const run = await runProcess(binary, [...prefix, url, '--quiet', '--output=json', `--output-path=${outputPath}`,
    '--chrome-flags=--headless=new --no-sandbox', ...presetArguments], LIGHTHOUSE_TIMEOUT_MS, environment);
  if (!fs.existsSync(outputPath)) return {formFactor, error: `Lighthouse failed (exit ${run.status}): ${run.stderr.trim().split('\n').pop()}`};
  return {formFactor, report: outputPath, ...summarizeLighthouse(JSON.parse(fs.readFileSync(outputPath, 'utf8')))};
}

/** Installed before any page script, so the observers see the whole load. */
function installVitalsObservers() {
  window.__zankerVitals = {lcp: 0, cls: 0, longTasks: []};
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.__zankerVitals.lcp = entry.startTime;
  }).observe({type: 'largest-contentful-paint', buffered: true});
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (!entry.hadRecentInput) window.__zankerVitals.cls += entry.value;
    }
  }).observe({type: 'layout-shift', buffered: true});
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.__zankerVitals.longTasks.push({start: entry.startTime, duration: entry.duration});
  }).observe({type: 'longtask', buffered: true});
}

function readVitals() {
  const vitals = window.__zankerVitals || {lcp: 0, cls: 0, longTasks: []};
  const paint = performance.getEntriesByType('paint').find((entry) => entry.name === 'first-contentful-paint');
  const fcp = paint ? paint.startTime : 0;
  const tbt = vitals.longTasks.filter((task) => task.start >= fcp).reduce((sum, task) => sum + Math.max(0, task.duration - 50), 0);
  const resources = performance.getEntriesByType('resource');
  const navigation = performance.getEntriesByType('navigation')[0];
  const smallTargets = [...document.querySelectorAll('a, button, input, select, textarea, [role="button"]')]
    .map((element) => element.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0 && (box.width < 24 || box.height < 24)).length;
  return {
    lcp: Math.round(vitals.lcp), cls: Number(vitals.cls.toFixed(3)), tbt: Math.round(tbt), fcp: Math.round(fcp),
    requests: resources.length + 1,
    transferKilobytes: Math.round((resources.reduce((sum, entry) => sum + (entry.transferSize || 0), 0) + (navigation ? navigation.transferSize : 0)) / 1024),
    domElements: document.getElementsByTagName('*').length,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
    smallTapTargets: smallTargets,
  };
}

function rateVitals(metrics) {
  return Object.fromEntries(Object.entries(LAB_THRESHOLDS).map(([name, limit]) => [name, metrics[name] <= limit ? 'good' : 'needs improvement']));
}

async function measureFormFactor(browser, url, formFactor) {
  const settings = FORM_FACTORS[formFactor];
  const context = await browser.newContext(settings);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.addInitScript(installVitalsObservers);
  if (formFactor === 'mobile') {
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', {offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8});
    await session.send('Emulation.setCPUThrottlingRate', {rate: 4});
  }
  await page.goto(url, {waitUntil: 'load', timeout: 90000});
  await page.waitForTimeout(3000);
  const metrics = await page.evaluate(readVitals);
  await context.close();
  return {formFactor, metrics, ratings: rateVitals(metrics), consoleErrors: consoleErrors.slice(0, 10)};
}

async function measureLabMetrics(chromium, url, formFactors) {
  const browser = await chromium.launch({headless: true});
  try {
    const results = [];
    for (const formFactor of formFactors) results.push(await measureFormFactor(browser, url, formFactor));
    return results;
  } finally {
    await browser.close();
  }
}

async function loadDocument({project, url, file}) {
  if (file) return {html: fs.readFileSync(path.resolve(project, String(file)), 'utf8'), url: null};
  if (!url) throw new Error('--url or --file required');
  const parsed = new URL(String(url));
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP(S) URLs can be audited');
  const response = await fetch(parsed, {redirect: 'follow', signal: AbortSignal.timeout(30000)});
  return {html: await response.text(), url: new URL(response.url || parsed.href), status: response.status};
}

function parseFormFactors(value) {
  const requested = String(value || 'mobile,desktop').split(',').map((part) => part.trim()).filter(Boolean);
  const unknown = requested.filter((name) => !FORM_FACTORS[name]);
  if (unknown.length) throw new Error(`Unknown form factor: ${unknown.join(', ')}`);
  return requested;
}

/** Lighthouse finds Chrome on its own; without CHROME_PATH it is pointed at Playwright's Chromium when that resolves. */
async function lighthouseEnvironment(searchRoots, loadChromium) {
  if (process.env.CHROME_PATH) return process.env;
  const chromium = await loadChromium(searchRoots).catch(() => null);
  const executable = typeof chromium?.executablePath === 'function' ? chromium.executablePath() : '';
  if (!executable || !fs.existsSync(executable)) return process.env;
  return {...process.env, CHROME_PATH: executable};
}

async function runRuntimeLayer({document, formFactors, lighthouse, searchRoots, loadChromium, outputDirectory}) {
  if (!document.url) return {engine: 'none', results: [], limitation: 'Audited a file: no runtime metrics without a URL.'};
  const command = lighthouse === false ? null : lighthouseCommand(searchRoots);
  if (command) {
    const environment = await lighthouseEnvironment(searchRoots, loadChromium);
    const results = [];
    for (const formFactor of formFactors) results.push(await runLighthouse(command, document.url.href, formFactor, outputDirectory, environment));
    return {engine: 'lighthouse', results, limitation: null};
  }
  const chromium = await loadChromium(searchRoots);
  if (!chromium) return {engine: 'none', results: [], limitation: 'Neither Lighthouse nor Playwright resolved: only static checks ran. Install one of them (in the project or in the plugin data folder) for runtime scores.'};
  return {engine: 'playwright', results: await measureLabMetrics(chromium, document.url.href, formFactors),
    limitation: 'Lab metrics from Playwright, not Lighthouse scores: TBT approximates Lighthouse from long tasks after first paint.'};
}

/**
 * Audits one page and writes `report.json` under `.zanker/quality/<name>/`.
 *
 * @param {object} options
 * @param {string} options.project Absolute path of the project.
 * @param {string} [options.url] Page to audit.
 * @param {string} [options.file] HTML file to audit statically instead of a URL.
 * @param {string} [options.formFactors] Comma separated: mobile, desktop.
 * @param {boolean} [options.lighthouse] False skips Lighthouse even when installed.
 * @param {string} [options.name] Report folder name.
 * @param {(searchRoots: string[]) => Promise<object|null>} [options.loadChromium] Seam for tests.
 * @returns {Promise<object>} The report.
 */
export async function auditQuality(options) {
  const project = path.resolve(options.project);
  const formFactors = parseFormFactors(options.formFactors);
  const document = await loadDocument({project, url: options.url, file: options.file});
  const outputDirectory = resolveWithin(project, path.join('.zanker', 'quality', toSafeSlug(options.name || `${Date.now()}`)));
  fs.mkdirSync(outputDirectory, {recursive: true});
  const checks = runStaticChecks(document);
  const runtime = await runRuntimeLayer({
    document, formFactors, lighthouse: options.lighthouse,
    searchRoots: dependencySearchRoots(project),
    loadChromium: options.loadChromium || resolveChromium, outputDirectory,
  });
  const report = {
    target: document.url ? document.url.href : String(options.file),
    formFactors,
    staticScores: scoreCategories(checks),
    failedChecks: checks.filter((check) => !check.passed),
    runtime,
    limitations: [
      'Static scores weigh Zanker checks by severity; they are not Lighthouse scores.',
      'Automated checks cover part of WCAG; keyboard, screen reader and contrast-in-context still need manual review (audit.sh --axe adds axe-core).',
      runtime.limitation,
    ].filter(Boolean),
    report: path.join(outputDirectory, 'report.json'),
  };
  writeJsonFile(report.report, report);
  return report;
}
