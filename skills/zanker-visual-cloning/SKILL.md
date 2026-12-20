---
name: zanker-visual-cloning
description: Reproduce a visual reference (URL, screenshot, video, Figma frame) with high fidelity in the user's project: download its static files with wget or Playwright, reverse engineer tokens, effects and behaviors from the real code, rebuild and measure pixel by pixel. Use for clone, replicate, match, or reproduce an effect or scroll experience.
metadata:
  author: zanker
  version: "1.2.0"
---

<skill name="zanker-visual-cloning">

<purpose>
Visual Cloning. Turn a reference into the same look and the same behavior in the user's context, proven
by measurement rather than by eye.

<why_this_matters>
A reproduction guessed from a screenshot gets the palette roughly right and every effect wrong: the
easing, the scroll distance, the stagger, the shader. The reference's own files hold the exact values.
Reading them is the difference between "inspired by" and "indistinguishable from".
</why_this_matters>
</purpose>

<when_to_use>
<triggers>
<trigger>clone this site or screen</trigger>
<trigger>make it look and behave like this reference</trigger>
<trigger>reproduce this effect, animation or scroll experience</trigger>
<trigger>replicate a visual reference with high fidelity</trigger>
</triggers>
<not_for>
Not for a reference that is only loose inspiration for a new direction: use zanker-design-intelligence or
zanker-art-direction. Not for login, checkout or payment pages of a third party.
</not_for>
</when_to_use>

<knowledge>
Read `${CLAUDE_PLUGIN_ROOT}/knowledge/index.json` first, then load from
`${CLAUDE_PLUGIN_ROOT}/knowledge/` only the packs named below.

<pack>motion-design</pack>
<pack>web-design</pack>
<pack>design-tokens</pack>
<pack>quality-gates</pack>
</knowledge>

<autonomy>
Run the whole loop without asking: capture, analysis, reading the downloaded code, building inside the
requested scope, rendering, comparing and iterating. Do not ask which palette, font size or easing to
use: the reference answers that. Stop only for the actions in the agent's requires_confirmation list
(installing a dependency, running project code with `--allow-execution`, edits outside the requested
scope). When several dependencies are needed, ask once with the full list and keep working on what does
not depend on them.
</autonomy>

<process>
<step n="1">Identify the reference type and the target. URL: capture it. Screenshot: read it at full size and crop the regions you measure. Video: extract frames with `ffmpeg -i <file> -vf fps=10 <dir>/%04d.png` when ffmpeg exists, to time the motion. Figma frame: use the Figma tools the host exposes. Target: the exact project path, screen or component the user named.</step>
<step n="2">Capture a URL with `bash ${CLAUDE_PLUGIN_ROOT}/scripts/capture-reference.sh --project <absolute path> --url <reference> [--engine auto|wget|playwright|fetch] [--id <name>]`. `auto` runs wget for the static tree and Playwright, when it resolves, for the rendered DOM, HAR, screenshots at 1440x900 and 390x844, scroll and pointer frames, a video and runtime animation facts; a fetch pass then downloads what both missed (CSS backgrounds, chunks, fonts, models, source maps). Everything lands in `.zanker/references/<id>/`.</step>
<step n="3">Reverse engineer with `bash ${CLAUDE_PLUGIN_ROOT}/scripts/analyze-reference.sh --project <absolute path> --id <id>`. Read `analysis.json`: tokens, typography, breakpoints, keyframes, easings, scroll-driven rules, hover rules, visual effects, libraries with version, shaders extracted to `shaders/`, original sources recovered from source maps into `sources/`, and `entryPoints` with file and line for every timeline, ScrollTrigger, renderer, observer and pointer listener.</step>
<step n="4">Open the files and lines in `entryPoints`, `sources/` and `shaders/`, and write an effect inventory: for each effect its trigger (load, scroll position, scroll velocity, hover, pointer, time), technique (CSS keyframes, transition, scroll-driven CSS, WAAPI, GSAP timeline, WebGL shader, canvas, Lottie, video), exact parameters (duration, delay, stagger, easing curve, distances, scroll start and end) and the evidence file and line. Treat `effectCandidates` as leads to confirm, not as findings.</step>
<step n="5">Map the inventory onto the target project: run zanker-project-dna when the stack is unknown, then choose for each effect the implementation that keeps its parameters in the project's stack. Prefer the same technique family; a library the reference uses is installed from its official package under its license, never lifted from the minified bundle. Write the reference tokens into the project's token system for the requested scope.</step>
<step n="6">Rebuild structure first (grid, spacing, type scale, breakpoints), then surface (color, radius, shadow, texture), then motion and interaction, then states the reference shows (hover, focus, open, scrolled).</step>
<step n="7">Render the candidate at the same viewports with `audit.sh` or the project's dev server, and compare with `bash ${CLAUDE_PLUGIN_ROOT}/scripts/compare-reference.sh --project <absolute path> --reference <reference png> --candidate <candidate png> --name <slug>`. Fix the regions in `worstRegions` first; a size delta is a layout error to fix before any pixel.</step>
<step n="8">Iterate steps 6 and 7 until similarity reaches the target or six rounds pass. Target: at least 0.95 at threshold 0.1 for each viewport when content matches; when content was substituted, judge layout from the worst regions outside the substituted areas. Compare motion numerically against `runtime.json` animations and the keyframes: durations within 10 percent, same easing curve, same trigger.</step>
<step n="9">Run the gates: zanker-accessibility-audit (the reproduction keeps focus states and honors prefers-reduced-motion even when the reference did not), zanker-performance-audit for WebGL, video and large media, and zanker-responsive-audit.</step>
<step n="10">Report the effect inventory with a status per effect (reproduced, approximated with the reason, not reproduced with the reason), similarity per viewport, every substituted asset, and every limitation of the capture.</step>
</process>

<deliverables>
<deliverable>Capture folder and analysis.json for each reference URL</deliverable>
<deliverable>Effect inventory with evidence file and line per effect</deliverable>
<deliverable>Implementation inside the requested scope</deliverable>
<deliverable>Comparison reports and diff images per viewport</deliverable>
<deliverable>List of substituted brand assets</deliverable>
</deliverables>

<acceptance_gates>
<gate>Every reproduced effect cites the reference file and line its parameters came from</gate>
<gate>Similarity is measured, not estimated, for every viewport reported</gate>
<gate>Reduced motion and keyboard focus work in the reproduction</gate>
<gate>Every claim of a check that ran is backed by evidence you can point to.</gate>
</acceptance_gates>

<fallback>
Without Node.js, download with `wget --page-requisites --span-hosts --adjust-extension <url>` into
`.zanker/references/<id>/assets` and read the files directly. Without Playwright, the capture still runs
with wget and fetch; say that runtime facts, screenshots and frames are missing, and take reference
screenshots from the user or from the project's own browser tooling.
</fallback>

<invariants>
<invariant>A capture is one page view: the files a browser loads for it and what they reference. No crawling of other pages, no credentials, no paywall or login bypass.</invariant>
<invariant>Effects and behaviors are re-implemented in the project's code. Third-party code is never pasted from a minified bundle into the product; libraries come from their official package under their license.</invariant>
<invariant>Logos, trademarks, photography, illustrations, copy and licensed font files of the reference are not shipped into the product unless the user owns them or the license allows it; use placeholders or licensed equivalents and list each substitution.</invariant>
<invariant>Never reproduce a third party's login, checkout or payment page as a working page.</invariant>
<invariant>Captured files stay under `.zanker/`, which must be gitignored; they are never committed or published.</invariant>
<invariant>Code and project design system remain implementation source of truth outside the requested scope.</invariant>
<invariant>Do not invent product research, visual-test outcomes or browser screenshots.</invariant>
</invariants>

<resources>
This skill lives at `${CLAUDE_PLUGIN_ROOT}/skills/zanker-visual-cloning/SKILL.md`. Claude Code substitutes
`${CLAUDE_PLUGIN_ROOT}` with the real install path when it loads this file, so use these paths
literally. Scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/` (PowerShell twins in `scripts/windows/`)
and always take `--project <absolute path>` pointing at the user's repository. On Cursor the
variable is `${CURSOR_PLUGIN_ROOT}`. There is no global Zanker CLI. Playwright is resolved from the
project, the working directory or `${CLAUDE_PLUGIN_DATA}`; installing it there once, with approval,
makes it available to every project.
<contracts>
<rule>Apply `${CLAUDE_PLUGIN_ROOT}/rules/zanker.mdc` (anti-slop, existing system first, evidence). The agent already carries that rule. Do not paste it again, and do not paste all 130 knowledge rules into context.</rule>
</contracts>
</resources>

</skill>
