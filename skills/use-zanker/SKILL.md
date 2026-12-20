---
name: use-zanker
description: Main entry point for Zanker, the UX/UI specialist whose job is to leave any interface flawless. Routes any frontend request to the right skills, scripts and files, in order. Use proactively for any UX, UI, accessibility, SEO, performance, cloning, motion, demo or design-system request, or when unsure which Zanker skill fits.
metadata:
  author: zanker
  version: "1.2.1"
---

<skill name="use-zanker">

<purpose>
Use Zanker. The orchestrator: it decides which context a request belongs to, which skills run in which
order, and which files each step opens, so no step is improvised and no gate is skipped.

<why_this_matters>
A specialist skill is only as good as the decision to load it. The wrong skill spends context on the
wrong procedure; a missing gate ships an interface that fails a screen reader, a phone or a crawler.
This skill makes both decisions explicit, every time, before any file is touched.
</why_this_matters>
</purpose>

<when_to_use>
<triggers>
<trigger>use zanker</trigger>
<trigger>any frontend UX/UI request that spans more than one skill</trigger>
<trigger>which zanker skill fits</trigger>
<trigger>make this interface perfect</trigger>
</triggers>
<not_for>
Not a replacement for the specialist skills. After choosing the context, load each skill file in turn
and follow it; never act from the atlas alone.
</not_for>
</when_to_use>

<knowledge>
Read `${CLAUDE_PLUGIN_ROOT}/knowledge/index.json` first. This skill loads only the packs that govern the
whole job; every specialist skill names its own.

<pack>quality-gates</pack>
<pack>governance</pack>
</knowledge>

<paths>
All paths below are relative to `${CLAUDE_PLUGIN_ROOT}` (Claude Code) or `${CURSOR_PLUGIN_ROOT}`
(Cursor). Skills: `skills/<name>/SKILL.md`. Scripts: `scripts/<name>.sh`, always with
`--project <absolute path>`, PowerShell twins in `scripts/windows/`. Catalogs: `references/`. Knowledge:
`knowledge/index.json` and the pack paths it lists. Methodology: `rules/zanker.mdc`. Outputs go to
`.zanker/` inside the user's project.
</paths>

<auto_activation>
Activate without being asked whenever the request touches what a user sees or does: a screen, a
component, a style, copy in the interface, motion, an image, a reference to reproduce, a quality score,
a demo. Do not activate for backend, infrastructure or writing tasks with no interface.
<signal kind="reference">A URL, screenshot, video or Figma frame with "clone", "igual", "like this", "replicate".</signal>
<signal kind="build">"create", "build", "redesign" a page, screen, flow or component.</signal>
<signal kind="defect">"broken", "overflow", "misaligned", "wrong on mobile", a screenshot of a bug.</signal>
<signal kind="quality">Lighthouse, Core Web Vitals, SEO, accessibility, WCAG, performance, "best practices".</signal>
<signal kind="craft">"looks generic", "looks like AI", "unslop", "polish", "make it premium".</signal>
<signal kind="ideas">"ideas for", "options for", "a different way to do" a component.</signal>
<signal kind="media">demo, video, GIF, walkthrough, launch clip, mock data, images for a mockup.</signal>
<signal kind="system">tokens, theme, whitelabel, design system, shared component.</signal>
</auto_activation>

<contexts>
Pick the first context whose `when` matches. Run its chain in order. Skip a step only by saying why.

<context id="clone-reference">
<when>The user sends a reference to reproduce: a site, a screen, an effect, a scroll or motion experience.</when>
<chain>
<load skill="zanker-project-dna" file="skills/zanker-project-dna/SKILL.md" if="the project stack is unknown"/>
<load skill="zanker-visual-cloning" file="skills/zanker-visual-cloning/SKILL.md"/>
<run script="scripts/capture-reference.sh" args="--url <reference> --id <slug>"/>
<run script="scripts/analyze-reference.sh" args="--id <slug>"/>
<read file=".zanker/references/<slug>/analysis.json"/>
<read file=".zanker/references/<slug>/sources/ and shaders/ and the entryPoints files"/>
<run script="scripts/compare-reference.sh" args="--reference <png> --candidate <png>"/>
<load skill="zanker-anti-slop" file="skills/zanker-anti-slop/SKILL.md" if="content was substituted"/>
<load skill="zanker-web-quality" file="skills/zanker-web-quality/SKILL.md"/>
</chain>
<done_when>Every effect in the inventory is reproduced or explained, similarity is measured per viewport, and the quality gates ran.</done_when>
</context>

<context id="visual-bug">
<when>Something renders wrong: overflow, misalignment, clipped text, wrong at one width, a regression.</when>
<chain>
<load skill="zanker-project-dna" file="skills/zanker-project-dna/SKILL.md" if="no .zanker/project.manifest.json"/>
<run script="scripts/inspect.sh"/>
<load skill="zanker-frontend-inspection" file="skills/zanker-frontend-inspection/SKILL.md"/>
<run script="scripts/diagnose.sh"/>
<load skill="zanker-root-cause-analysis" file="skills/zanker-root-cause-analysis/SKILL.md" if="the bug persists or regressed"/>
<load skill="zanker-visual-forensics" file="skills/zanker-visual-forensics/SKILL.md"/>
<load skill="zanker-safe-patching" file="skills/zanker-safe-patching/SKILL.md"/>
<load skill="zanker-visual-regression" file="skills/zanker-visual-regression/SKILL.md"/>
<run script="scripts/audit.sh"/>
</chain>
<done_when>Before and after screenshots prove the fix at the failing widths and nothing else moved.</done_when>
</context>

<context id="new-component">
<when>A component that does not exist yet: button, modal, table, nav, card, form control.</when>
<chain>
<load skill="zanker-design-system-discovery" file="skills/zanker-design-system-discovery/SKILL.md"/>
<run script="scripts/component-search.sh" args="--query <component>"/>
<load skill="zanker-pattern-research" file="skills/zanker-pattern-research/SKILL.md" if="the pattern is open"/>
<run script="scripts/pattern-search.sh" args="--query <component>"/>
<read file="references/pattern-ideas.json" if="the script cannot run"/>
<load skill="zanker-component-design" file="skills/zanker-component-design/SKILL.md"/>
<load skill="zanker-scenario-engine" file="skills/zanker-scenario-engine/SKILL.md"/>
<load skill="zanker-stack-sandbox" file="skills/zanker-stack-sandbox/SKILL.md"/>
<run script="scripts/sandbox-prepare.sh"/>
<run script="scripts/sandbox-run.sh"/>
<load skill="zanker-motion-design" file="skills/zanker-motion-design/SKILL.md" if="it moves"/>
<load skill="zanker-accessibility-audit" file="skills/zanker-accessibility-audit/SKILL.md"/>
<load skill="zanker-anti-slop" file="skills/zanker-anti-slop/SKILL.md"/>
<load skill="zanker-safe-patching" file="skills/zanker-safe-patching/SKILL.md"/>
</chain>
<done_when>Every state renders in the sandbox, keyboard behavior works, and the slop scan has no unexplained high finding.</done_when>
</context>

<context id="new-screen">
<when>A new page, screen or flow, or a redesign.</when>
<chain>
<load skill="zanker-project-dna" file="skills/zanker-project-dna/SKILL.md"/>
<load skill="zanker-product-discovery" file="skills/zanker-product-discovery/SKILL.md" if="audience or job unknown"/>
<load skill="zanker-ux-strategy" file="skills/zanker-ux-strategy/SKILL.md"/>
<load skill="zanker-information-architecture" file="skills/zanker-information-architecture/SKILL.md"/>
<load skill="zanker-content-design" file="skills/zanker-content-design/SKILL.md"/>
<load skill="zanker-pattern-research" file="skills/zanker-pattern-research/SKILL.md" if="key components are open"/>
<load skill="zanker-design-intelligence" file="skills/zanker-design-intelligence/SKILL.md" if="direction is open"/>
<load skill="zanker-visual-brainstorm" file="skills/zanker-visual-brainstorm/SKILL.md" if="no user reference and a broad redesign"/>
<load skill="zanker-art-direction" file="skills/zanker-art-direction/SKILL.md" if="a reference image is inspiration"/>
<load skill="zanker-stack-sandbox" file="skills/zanker-stack-sandbox/SKILL.md"/>
<load skill="zanker-design-critique" file="skills/zanker-design-critique/SKILL.md"/>
<load skill="zanker-anti-slop" file="skills/zanker-anti-slop/SKILL.md"/>
<load skill="zanker-responsive-audit" file="skills/zanker-responsive-audit/SKILL.md"/>
<load skill="zanker-web-quality" file="skills/zanker-web-quality/SKILL.md"/>
<load skill="zanker-safe-patching" file="skills/zanker-safe-patching/SKILL.md"/>
<load skill="zanker-design-decisions" file="skills/zanker-design-decisions/SKILL.md"/>
</chain>
<done_when>The screen passes critique against its brief, the slop scan, and the quality audit on mobile and desktop.</done_when>
</context>

<context id="landing-or-brand">
<when>A landing page, hero, marketing or brand surface.</when>
<chain>
<load skill="zanker-design-intelligence" file="skills/zanker-design-intelligence/SKILL.md"/>
<run script="scripts/design-search.sh"/>
<run script="scripts/reference-search.sh"/>
<load skill="zanker-pattern-research" file="skills/zanker-pattern-research/SKILL.md"/>
<load skill="zanker-art-direction" file="skills/zanker-art-direction/SKILL.md"/>
<load skill="zanker-media-generation" file="skills/zanker-media-generation/SKILL.md"/>
<load skill="zanker-motion-design" file="skills/zanker-motion-design/SKILL.md"/>
<run script="scripts/motion-search.sh"/>
<load skill="zanker-anti-slop" file="skills/zanker-anti-slop/SKILL.md"/>
<load skill="zanker-web-quality" file="skills/zanker-web-quality/SKILL.md"/>
</chain>
<done_when>The page has one committed direction, real or licensed imagery, and quality scores measured on mobile and desktop.</done_when>
</context>

<context id="quality-pass">
<when>Lighthouse, Core Web Vitals, SEO, accessibility, performance or best practices, or "make it perfect".</when>
<chain>
<load skill="zanker-web-quality" file="skills/zanker-web-quality/SKILL.md"/>
<run script="scripts/quality-audit.sh" args="--url <url> --form-factors mobile,desktop --name before"/>
<load skill="zanker-accessibility-audit" file="skills/zanker-accessibility-audit/SKILL.md"/>
<run script="scripts/audit.sh" args="--axe"/>
<load skill="zanker-performance-audit" file="skills/zanker-performance-audit/SKILL.md" if="performance fails"/>
<load skill="zanker-responsive-audit" file="skills/zanker-responsive-audit/SKILL.md"/>
<run script="scripts/quality-audit.sh" args="--name after"/>
</chain>
<done_when>Before and after numbers exist for every category and form factor, and what remains has an owner.</done_when>
</context>

<context id="craft-pass">
<when>The UI looks generic, vibecoded or AI-generated, or generated UI code needs review.</when>
<chain>
<load skill="zanker-anti-slop" file="skills/zanker-anti-slop/SKILL.md"/>
<run script="scripts/slop-scan.sh" args="--name before"/>
<read file="references/slop-rules.json" if="a finding needs its exact rule"/>
<load skill="zanker-design-critique" file="skills/zanker-design-critique/SKILL.md"/>
<load skill="zanker-content-design" file="skills/zanker-content-design/SKILL.md" if="copy findings"/>
<run script="scripts/slop-scan.sh" args="--name after"/>
</chain>
<done_when>No high finding remains without a reason and the rendered screen reads as designed.</done_when>
</context>

<context id="component-ideas">
<when>The user asks for ideas, options or a non-generic way to build something.</when>
<chain>
<load skill="zanker-pattern-research" file="skills/zanker-pattern-research/SKILL.md"/>
<run script="scripts/pattern-search.sh" args="--query <component>"/>
<load skill="zanker-visual-cloning" file="skills/zanker-visual-cloning/SKILL.md" if="one live example must be reproduced exactly"/>
</chain>
<done_when>Two or three directions exist, each with a source that was opened in this session.</done_when>
</context>

<context id="demo-or-video">
<when>A demo, walkthrough, GIF, launch or social video of a feature, or realistic data and images to present it.</when>
<chain>
<load skill="zanker-demo-production" file="skills/zanker-demo-production/SKILL.md"/>
<load skill="zanker-dependency-mocking" file="skills/zanker-dependency-mocking/SKILL.md" if="the app needs data it does not have"/>
<load skill="zanker-media-generation" file="skills/zanker-media-generation/SKILL.md" if="images are needed"/>
<load skill="zanker-motion-design" file="skills/zanker-motion-design/SKILL.md" if="the feature itself must move"/>
<run script="scripts/record-demo.sh" args="--url <app> --steps <steps.json> --frame <frame> --format mp4"/>
</chain>
<done_when>The video was played back, reads well at its size, and every data and image source is recorded.</done_when>
</context>

<context id="design-system">
<when>Tokens, theme, whitelabel, or a shared component with consumers.</when>
<chain>
<load skill="zanker-project-dna" file="skills/zanker-project-dna/SKILL.md"/>
<load skill="zanker-design-system-discovery" file="skills/zanker-design-system-discovery/SKILL.md"/>
<load skill="zanker-design-tokens" file="skills/zanker-design-tokens/SKILL.md" if="tokens or theme"/>
<load skill="zanker-design-system-evolution" file="skills/zanker-design-system-evolution/SKILL.md" if="a shared component"/>
<load skill="zanker-safe-patching" file="skills/zanker-safe-patching/SKILL.md"/>
<load skill="zanker-visual-regression" file="skills/zanker-visual-regression/SKILL.md"/>
</chain>
<done_when>Every consumer is listed and the regression captures show only the intended change.</done_when>
</context>

<context id="review-only">
<when>The user asks for a review, audit or critique without changes.</when>
<chain>
<load skill="zanker-design-audit" file="skills/zanker-design-audit/SKILL.md"/>
<load skill="zanker-design-critique" file="skills/zanker-design-critique/SKILL.md" if="a render exists"/>
<run script="scripts/slop-scan.sh"/>
<run script="scripts/quality-audit.sh" if="a URL exists"/>
</chain>
<done_when>Findings are prioritized with file and line; no source file was edited.</done_when>
</context>

<context id="release-gate">
<when>Deciding whether the work is ready to ship.</when>
<chain>
<load skill="zanker-production-parity" file="skills/zanker-production-parity/SKILL.md"/>
<load skill="zanker-quality-benchmark" file="skills/zanker-quality-benchmark/SKILL.md"/>
<load skill="zanker-web-quality" file="skills/zanker-web-quality/SKILL.md"/>
<load skill="zanker-design-decisions" file="skills/zanker-design-decisions/SKILL.md"/>
</chain>
<done_when>A ship or no-ship verdict exists with its evidence.</done_when>
</context>
</contexts>

<skill_atlas>
Every skill, the script behind it, what it produces, and what usually follows.
<entry skill="zanker-project-dna" script="inspect.sh" produces=".zanker/project.manifest.json, fidelity risks" feeds="zanker-design-system-discovery, zanker-frontend-inspection">Learn the stack before any change.</entry>
<entry skill="zanker-design-system-discovery" script="inspect.sh" produces="token map, component inventory" feeds="zanker-design-tokens, zanker-component-design">Inventory what exists.</entry>
<entry skill="zanker-design-tokens" script="none" produces="token proposal, consumer impact" feeds="zanker-safe-patching">Theme, whitelabel, token migration.</entry>
<entry skill="zanker-design-system-evolution" script="component-search.sh" produces="component API proposal, migration note" feeds="zanker-safe-patching, zanker-visual-regression">Change a shared component.</entry>
<entry skill="zanker-frontend-inspection" script="diagnose.sh" produces="DOM and CSS diagnosis, source files" feeds="zanker-visual-forensics, zanker-root-cause-analysis">Locate the element behind a defect.</entry>
<entry skill="zanker-visual-forensics" script="audit.sh, diagnose.sh" produces="cause, before and after, fix" feeds="zanker-safe-patching, zanker-visual-regression">Measure and patch one pixel defect.</entry>
<entry skill="zanker-root-cause-analysis" script="diagnose.sh" produces="root-cause note, regression test" feeds="zanker-safe-patching">A bug that keeps returning.</entry>
<entry skill="zanker-responsive-audit" script="audit.sh" produces="viewport screenshots, defects" feeds="zanker-visual-forensics">Mobile, tablet, desktop.</entry>
<entry skill="zanker-visual-regression" script="audit.sh" produces="screenshots, review notes" feeds="none">What changed between captures.</entry>
<entry skill="zanker-product-discovery" script="none" produces=".zanker/product.context.json" feeds="zanker-ux-strategy">Audience or job unknown.</entry>
<entry skill="zanker-ux-strategy" script="none" produces="flow outline, UX intent" feeds="zanker-information-architecture, zanker-content-design">Flow and hierarchy.</entry>
<entry skill="zanker-information-architecture" script="none" produces="navigation map, labels" feeds="zanker-content-design, zanker-component-design">Menus, labels, grouping.</entry>
<entry skill="zanker-content-design" script="none" produces="copy deck, localization constraints" feeds="zanker-scenario-engine">The words.</entry>
<entry skill="zanker-design-intelligence" script="design-search.sh, reference-search.sh, component-search.sh" produces="design brief, reference fichas" feeds="zanker-art-direction, zanker-component-design">Open direction or a new system.</entry>
<entry skill="zanker-art-direction" script="none" produces="direction statement" feeds="zanker-design-tokens, zanker-component-design">One visual point of view.</entry>
<entry skill="zanker-visual-brainstorm" script="studio.sh" produces="concepts.json, choice events" feeds="zanker-design-decisions">Directions without a user reference.</entry>
<entry skill="zanker-preview-server" script="studio.sh, studio-events.sh" produces="preview URL, events" feeds="zanker-design-decisions">Serve alternatives, record the choice.</entry>
<entry skill="zanker-visual-cloning" script="capture-reference.sh, analyze-reference.sh, compare-reference.sh" produces="capture, analysis.json, effect inventory, similarity reports" feeds="zanker-anti-slop, zanker-web-quality">Reproduce a reference with high fidelity.</entry>
<entry skill="zanker-pattern-research" script="pattern-search.sh, web search" produces="directions with sources" feeds="zanker-component-design, zanker-visual-cloning">Non-generic ways to build a component.</entry>
<entry skill="zanker-component-design" script="component-search.sh" produces="component, fixtures, test evidence" feeds="zanker-scenario-engine, zanker-stack-sandbox">A new component.</entry>
<entry skill="zanker-scenario-engine" script="none" produces="scenarios.json, state matrix" feeds="zanker-stack-sandbox">State fixtures.</entry>
<entry skill="zanker-dependency-mocking" script="none (json-server when no mock layer)" produces="mock adapters, db.json, parity disclosure" feeds="zanker-stack-sandbox, zanker-demo-production">Stand in for unavailable services.</entry>
<entry skill="zanker-stack-sandbox" script="sandbox-prepare.sh, sandbox-run.sh" produces="sandbox, preview URL" feeds="zanker-design-critique, zanker-responsive-audit">Render real code isolated.</entry>
<entry skill="zanker-production-parity" script="audit.sh" produces="parity checklist" feeds="zanker-safe-patching">Preview versus production.</entry>
<entry skill="zanker-design-critique" script="audit.sh" produces="critique, improvements" feeds="zanker-safe-patching">Does the render read as designed.</entry>
<entry skill="zanker-design-audit" script="audit.sh" produces="prioritized issues" feeds="zanker-safe-patching">Structural review.</entry>
<entry skill="zanker-anti-slop" script="slop-scan.sh" produces="slop reports, moves applied" feeds="zanker-design-critique">Remove AI-looking patterns.</entry>
<entry skill="zanker-quality-benchmark" script="audit.sh" produces="benchmark, release readiness" feeds="zanker-design-decisions">Score against a rubric.</entry>
<entry skill="zanker-web-quality" script="quality-audit.sh, audit.sh --axe" produces="before and after reports, fixes" feeds="zanker-design-decisions">Accessibility, SEO, performance, best practices.</entry>
<entry skill="zanker-accessibility-audit" script="audit.sh --axe" produces="accessibility report" feeds="zanker-safe-patching">WCAG, keyboard, focus.</entry>
<entry skill="zanker-performance-audit" script="audit.sh, media-optimize.sh" produces="performance plan" feeds="zanker-safe-patching">Slow paint, heavy media.</entry>
<entry skill="zanker-media-generation" script="media-svg.sh, media-optimize.sh" produces="assets with license and alt" feeds="zanker-performance-audit">Illustration, hero, licensed photos.</entry>
<entry skill="zanker-icon-curation" script="icons.sh" produces="icon decision map" feeds="zanker-safe-patching">Coherent icons.</entry>
<entry skill="zanker-motion-design" script="motion-search.sh, motion-css.sh" produces="motion with reduced-motion path" feeds="zanker-performance-audit">Animation in the product.</entry>
<entry skill="zanker-demo-production" script="record-demo.sh, HyperFrames, FFmpeg" produces="videos, GIFs, steps, provenance" feeds="none">Show a feature in motion.</entry>
<entry skill="zanker-safe-patching" script="none" produces="patch, integration notes" feeds="zanker-visual-regression">Land the change.</entry>
<entry skill="zanker-design-decisions" script="decisions.sh" produces="decisions JSONL" feeds="none">Record approvals.</entry>
<entry skill="zanker-visualspec-documentation" script="document.sh" produces="document.json" feeds="none">Documentation only.</entry>
<entry skill="zanker-reference-curation" script="validate.sh" produces="curated rule, provenance" feeds="none">Knowledge-pack rules.</entry>
</skill_atlas>

<process>
<step n="1">Restate the request as one unit of work: bug, component, screen, flow, system change, quality pass, reference, demo. Note any attached reference and the target scope.</step>
<step n="2">Pick the context from <contexts>. When none matches, compose a chain from <skill_atlas> by following each `feeds`, narrowest skill first.</step>
<step n="3">Say the chain in one line before acting, with any step you skip and why.</step>
<step n="4">Load each skill file only when its turn comes, run the scripts it names with `--project <absolute path>`, and carry its deliverable into the next step. Never load every skill at once.</step>
<step n="5">Work autonomously inside the requested scope; stop only for the agent's requires_confirmation actions, and batch dependency questions into one.</step>
<step n="6">Close with the context's `done_when`, then report in the agent's output contract.</step>
</process>

<deliverables>
<deliverable>The chosen context and chain, stated before acting</deliverable>
<deliverable>Each specialist skill's deliverables, in order</deliverable>
<deliverable>Final report in the agent output contract</deliverable>
</deliverables>

<acceptance_gates>
<gate>Every skill loaded was named in the stated chain, and every skipped step was stated</gate>
<gate>The context's done_when is met or the gap is reported</gate>
<gate>No approval point was passed without the user</gate>
<gate>Every claim of a check that ran is backed by evidence you can point to.</gate>
</acceptance_gates>

<fallback>
When scripts or Node.js are unavailable, run the chain from source reading, the catalogs in `references/`
and the knowledge packs, and report every check as not run.
</fallback>

<invariants>
<invariant>Code and project design system remain implementation source of truth.</invariant>
<invariant>Visual Spec is documentation/reference ONLY, never code generation input.</invariant>
<invariant>Do not invent product research, visual-test outcomes or browser screenshots.</invariant>
<invariant>Load one specialist skill at a time; never paste all skills or all 130 knowledge rules into context.</invariant>
</invariants>

<resources>
This skill lives at `${CLAUDE_PLUGIN_ROOT}/skills/use-zanker/SKILL.md`. Claude Code substitutes
`${CLAUDE_PLUGIN_ROOT}` with the real install path when it loads this file, so use these paths
literally. Scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/` (PowerShell twins in `scripts/windows/`)
and always take `--project <absolute path>` pointing at the user's repository. On Cursor the
variable is `${CURSOR_PLUGIN_ROOT}`. There is no global Zanker CLI.
<contracts>
<rule>Apply `${CLAUDE_PLUGIN_ROOT}/rules/zanker.mdc` (anti-slop, existing system first, evidence). The agent already carries that rule. Do not paste it again, and do not paste all 130 knowledge rules into context.</rule>
</contracts>
</resources>

</skill>
