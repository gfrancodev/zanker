import {pathToFileURL} from 'node:url';

/**
 * Decides whether a user prompt is frontend UX/UI work that Zanker should own.
 *
 * Runs as a Claude Code UserPromptSubmit hook. It stays silent unless the prompt
 * carries a clear visual-frontend signal, because a false positive pushes design
 * methodology into backend, infra or writing tasks that have nothing to do with it.
 * Silence is the default: one strong signal, or two distinct weak ones, is required.
 */

/** Terms that on their own mean visual frontend work. */
const STRONG_SIGNALS = Object.freeze([
  /\bui\b/, /\bux\b/, /\bfront[- ]?end\b/, /\bcss\b/, /\bscss\b/, /\btailwind/, /\bstyled-components\b/,
  /\bdesign system\b/, /\bdesign tokens?\b/, /\blayout\b/, /\bresponsiv/, /\bwcag\b/, /\ba11y\b/,
  /\bacessibilidade\b/, /\baccessibility\b/, /\btipografia\b/, /\btypography\b/, /\bpaleta\b/,
  /\bpalette\b/, /\bdark mode\b/, /\bmodo escuro\b/, /\blanding page\b/, /\bhero\b/, /\bfigma\b/,
  /\bmicrointera/, /\banimac/, /\banimation/, /\bicones?\b/, /\bicons?\b/, /\btelas?\b/,
  /\bespacamento\b/, /\bspacing\b/, /\bcontraste\b/, /\bstorybook\b/, /\bshadcn\b/,
  /\bpixels?\b/, /\bmockup\b/, /\bwireframe\b/, /\blighthouse\b/, /\bseo\b/, /\bcore web vitals\b/, /\bparallax\b/,
  /\bwebgl\b/, /\bthree\.?js\b/, /\bgsap\b/, /\bscrolltrigger\b/, /\blottie\b/, /\bslop\b/, /\bunslop\b/,
  /\bexperiencias? visua(?:l|is)\b/, /\befeitos? visua(?:l|is)\b/, /\bvisual effects?\b/, /\bux\/ui\b/,
]);

/** Terms that suggest frontend work only when a second one agrees. */
const WEAK_SIGNALS = Object.freeze([
  /\bcomponentes?\b/, /\bcomponents?\b/, /\bpaginas?\b/, /\bpages?\b/, /\bbotao\b/, /\bbotoes\b/,
  /\bbuttons?\b/, /\bmodal\b/, /\bformularios?\b/, /\bforms?\b/, /\bestilos?\b/, /\bstyles?\b/,
  /\breact\b/, /\bvue\b/, /\bsvelte\b/, /\bangular\b/, /\bnext\.?js\b/, /\bdashboard\b/,
  /\bmenu\b/, /\bnavbar\b/, /\bsidebar\b/, /\bcards?\b/, /\btabelas?\b/, /\btables?\b/,
  /\boverflow\b/, /\bjsx\b/, /\btsx\b/, /\bcores\b/, /\bcolors?\b/, /\bfontes?\b/, /\bfonts?\b/,
  /\bheader\b/, /\bfooter\b/, /\bonboarding\b/, /\bbrowser\b/, /\bmobile\b/, /\bdesign\b/, /\bvisual\b/,
  /\bclon(?:e|a|ar)\b/, /\breplic(?:a|ar|ate)\b/, /\breproduz/, /\bsite\b/, /\breferencias?\b/, /\breference\b/,
  /\befeitos?\b/, /\beffects?\b/, /\bscroll\b/, /\bhover\b/, /\bdemo\b/, /\bvideos?\b/, /\bgif\b/, /\bmotion\b/,
  /\bperformance\b/, /\bdesktop\b/,
]);

/** Prompts the hook never touches, whatever they contain. */
const SKIP_RULES = Object.freeze([
  (text) => text.length < 12,
  (text) => text.startsWith('/'),
  (text) => text.includes('zanker'),
]);

const ROUTING_CONTEXT = 'This request looks like frontend UX/UI work. Before acting, load the '
  + '`use-zanker` skill from the zanker plugin (or delegate to the `zanker` subagent): it holds the '
  + 'atlas of every Zanker skill and the standard chains. State the chosen chain in one line, then '
  + 'follow it. If the request is not really visual frontend work, ignore this note.';

/**
 * Lowercases and strips accents so `animação` and `animacao` match the same rule.
 *
 * @param {string} prompt Raw prompt text.
 * @returns {string}
 */
export function normalizePrompt(prompt) {
  return String(prompt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * @param {string} prompt Raw prompt text.
 * @returns {boolean} True when the prompt is clearly visual frontend work.
 */
export function isFrontendPrompt(prompt) {
  const text = normalizePrompt(prompt);
  if (SKIP_RULES.some((rule) => rule(text))) return false;
  if (STRONG_SIGNALS.some((signal) => signal.test(text))) return true;
  return WEAK_SIGNALS.filter((signal) => signal.test(text)).length >= 2;
}

/**
 * Builds the hook output for one prompt, or null when the hook should stay silent.
 *
 * @param {string} prompt Raw prompt text.
 * @returns {{hookSpecificOutput: {hookEventName: string, additionalContext: string}} | null}
 */
export function buildHookOutput(prompt) {
  if (!isFrontendPrompt(prompt)) return null;
  return {hookSpecificOutput: {hookEventName: 'UserPromptSubmit', additionalContext: ROUTING_CONTEXT}};
}

async function readStandardInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function extractPrompt(rawInput) {
  try {
    return String(JSON.parse(rawInput).prompt || '');
  } catch {
    return '';
  }
}

function writeHookOutput(output) {
  if (!output) return;
  process.stdout.write(JSON.stringify(output));
}

async function main() {
  const rawInput = await readStandardInput();
  const prompt = extractPrompt(rawInput);
  const output = buildHookOutput(prompt);
  writeHookOutput(output);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(() => process.exit(0));
