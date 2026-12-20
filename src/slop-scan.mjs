import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {PLUGIN_ROOT, collectFiles, readJsonFile, resolveWithin, toPosixPath, toSafeSlug, writeJsonFile} from './common.mjs';

/**
 * Finds the visual and copy patterns that make an interface read as generated:
 * default fonts, purple gradients, glow, blur blobs, eyebrow labels, emoji
 * badges, cliches, removed focus rings, clickable divs, motion without a
 * reduced-motion path.
 *
 * The rules live in `references/slop-rules.json`, so they can grow without code.
 * Impeccable and Unslop can also run, through `--external`, when the user has
 * approved fetching them with npx; their output is attached, never merged.
 *
 * Execution flow:
 *   1. `loadRules`        compiles the rule file once
 *   2. `scanFile`         applies the file rules to one source file
 *   3. `scanProject`      applies the project rules across all files
 *   4. `runExternal`      Impeccable and Unslop, opt-in
 *   5. `scanForSlop`      public API
 */

const RULES_PATH = path.join(PLUGIN_ROOT, 'references', 'slop-rules.json');
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FINDINGS_PER_RULE = 25;

/** Configuration and rule catalogs: they name slop patterns without being interface. */
const IGNORED_FILE_NAMES = new Set(['package.json', 'tsconfig.json', 'slop-rules.json', 'components.json']);

/** Which rule file groups each extension belongs to. */
const FILE_GROUPS = Object.freeze({
  '.css': ['style'], '.scss': ['style'], '.sass': ['style'], '.less': ['style'],
  '.html': ['markup', 'style'], '.vue': ['markup', 'script', 'style'], '.svelte': ['markup', 'script', 'style'], '.astro': ['markup', 'script', 'style'],
  '.jsx': ['markup', 'script'], '.tsx': ['markup', 'script'], '.js': ['script'], '.ts': ['script'], '.mjs': ['script'],
  '.mdx': ['content', 'markup'], '.json': ['content'],
});

const EXTERNAL_TOOLS = Object.freeze([
  {name: 'impeccable', command: ['npx', ['-y', 'impeccable', 'detect', '--json']]},
  {name: 'unslop', command: ['npx', ['-y', 'unslop-mcp', 'audit', '--json', '--no-fail']]},
]);

function compile(pattern, flags) {
  return new RegExp(pattern, `${flags || ''}g`.replace(/g+/g, 'g'));
}

function loadRules() {
  const catalog = readJsonFile(RULES_PATH);
  return {
    weights: catalog.severityWeight,
    rules: catalog.rules.map((rule) => ({...rule, regex: compile(rule.pattern, rule.flags), unless: rule.unlessFile ? new RegExp(rule.unlessFile) : null})),
    projectRules: catalog.projectRules.map((rule) => ({...rule, requiresRegex: new RegExp(rule.requires), missingRegex: new RegExp(rule.missing)})),
  };
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

function isScannable(filePath) {
  if (!FILE_GROUPS[path.extname(filePath).toLowerCase()]) return false;
  if (/\.(min|test|spec|stories)\.|[\\/](fixtures?|__tests__)[\\/]/.test(filePath)) return false;
  if (IGNORED_FILE_NAMES.has(path.basename(filePath)) || path.basename(filePath).endsWith('-lock.json')) return false;
  return fs.statSync(filePath).size <= MAX_FILE_BYTES;
}

function scanFile({rules}, project, filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const groups = FILE_GROUPS[path.extname(filePath).toLowerCase()];
  const relative = toPosixPath(path.relative(project, filePath));
  const findings = [];
  for (const rule of rules) {
    if (!rule.files.some((group) => groups.includes(group))) continue;
    if (rule.unless && rule.unless.test(text)) continue;
    const matches = [...text.matchAll(rule.regex)];
    if (matches.length === 0 || matches.length < (rule.minPerFile || 1)) continue;
    for (const match of matches.slice(0, 5)) {
      findings.push({rule: rule.id, pillar: rule.pillar, severity: rule.severity, file: relative, line: lineAt(text, match.index),
        snippet: match[0].slice(0, 160), message: rule.message, fix: rule.fix, occurrencesInFile: matches.length});
    }
  }
  return {text, findings};
}

function scanProject({projectRules}, texts) {
  const corpus = texts.join('\n');
  return projectRules.filter((rule) => rule.requiresRegex.test(corpus) && !rule.missingRegex.test(corpus))
    .map((rule) => ({rule: rule.id, pillar: rule.pillar, severity: rule.severity, file: '(project)', line: 0, snippet: '', message: rule.message, fix: rule.fix, occurrencesInFile: 1}));
}

function capPerRule(findings) {
  const seen = new Map();
  return findings.filter((finding) => {
    const count = (seen.get(finding.rule) || 0) + 1;
    seen.set(finding.rule, count);
    return count <= MAX_FINDINGS_PER_RULE;
  });
}

function craftScore(findings, weights) {
  const perRule = new Map();
  for (const finding of findings) perRule.set(finding.rule, {severity: finding.severity, count: (perRule.get(finding.rule)?.count || 0) + 1});
  const penalty = [...perRule.values()].reduce((sum, entry) => sum + weights[entry.severity] * Math.min(entry.count, 5), 0);
  return Math.max(0, 100 - penalty);
}

function runExternal(target) {
  return EXTERNAL_TOOLS.map(({name, command: [binary, argumentList]}) => {
    const run = spawnSync(binary, [...argumentList, target], {encoding: 'utf8', timeout: 240000, maxBuffer: 32 * 1024 * 1024});
    if (run.error) return {tool: name, error: run.error.message};
    try {
      return {tool: name, exitCode: run.status, result: JSON.parse(run.stdout)};
    } catch {
      return {tool: name, exitCode: run.status, error: `no JSON output: ${String(run.stderr || run.stdout).trim().split('\n').pop()}`};
    }
  });
}

function countBy(findings, key) {
  const counts = {};
  for (const finding of findings) counts[finding[key]] = (counts[finding[key]] || 0) + 1;
  return counts;
}

/**
 * Scans a project, or one folder of it, for AI-slop patterns.
 *
 * @param {object} options
 * @param {string} options.project Absolute path of the project.
 * @param {string} [options.path] Folder or file inside the project to limit the scan to.
 * @param {boolean} [options.external] Also run Impeccable and Unslop through npx. Needs user approval.
 * @param {string} [options.name] Report folder name under `.zanker/slop/`.
 * @returns {object} Score, counts and findings with file and line.
 */
export function scanForSlop(options) {
  const project = path.resolve(options.project);
  const target = options.path ? resolveWithin(project, String(options.path)) : project;
  const compiled = loadRules();
  const files = fs.statSync(target).isFile() ? [target] : collectFiles(target, {matches: isScannable, maxEntries: 5000});
  const scanned = files.map((file) => scanFile(compiled, project, file));
  const findings = capPerRule([...scanned.flatMap((result) => result.findings), ...scanProject(compiled, scanned.map((result) => result.text))]);
  const report = {
    target,
    filesScanned: files.length,
    craftScore: craftScore(findings, compiled.weights),
    bySeverity: countBy(findings, 'severity'),
    byPillar: countBy(findings, 'pillar'),
    findings,
    external: options.external === true ? runExternal(target) : 'not run: pass --external after the user approves fetching impeccable and unslop-mcp with npx',
    note: 'The craft score is Zanker\'s own weighting of these rules, not an Impeccable or Unslop score. A finding is a lead: an existing design system that mandates the pattern overrides it.',
  };
  const outputDirectory = resolveWithin(project, path.join('.zanker', 'slop', toSafeSlug(options.name || `${Date.now()}`)));
  writeJsonFile(path.join(outputDirectory, 'report.json'), report);
  return {...report, report: path.join(outputDirectory, 'report.json')};
}
