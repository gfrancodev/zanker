---
name: zanker-web-quality
description: Bring a page or app to release quality in accessibility, SEO, performance and best practices on mobile, desktop and native surfaces, measured before and after with static checks, Lighthouse or Playwright lab metrics. Use for Lighthouse, Core Web Vitals, SEO or a pre-release quality pass.
metadata:
  author: zanker
  version: "1.2.1"
---

<skill name="zanker-web-quality">

<purpose>
Web Quality. One pass that leaves a surface correct for every user, every crawler and every device, with
numbers before and after.

<why_this_matters>
A beautiful screen that a screen reader cannot use, a crawler cannot index, or a mid-range phone takes
six seconds to paint is not a finished screen. These four categories fail silently: nobody sees them in a
design review, so they have to be measured.
</why_this_matters>
</purpose>

<when_to_use>
<triggers>
<trigger>Lighthouse score, Core Web Vitals, LCP, CLS, INP</trigger>
<trigger>SEO, metadata, structured data, indexing</trigger>
<trigger>accessibility, performance and best practices pass before release</trigger>
<trigger>make it perfect on mobile and desktop</trigger>
</triggers>
<not_for>
Not for a single WCAG question (zanker-accessibility-audit) or one slow animation (zanker-performance-audit):
those are narrower and run first when they fit.
</not_for>
</when_to_use>

<knowledge>
Read `${CLAUDE_PLUGIN_ROOT}/knowledge/index.json` first, then load from
`${CLAUDE_PLUGIN_ROOT}/knowledge/` only the packs named below.

<pack>quality-gates</pack>
<pack>performance</pack>
<pack>layout-responsive</pack>
<pack>apple-guidelines</pack>
<pack>material-fluent-carbon</pack>
</knowledge>

<platforms>
<platform name="web" when="a URL or HTML the browser renders">Run `quality-audit.sh` for mobile and desktop, plus `audit.sh --axe` for rendered accessibility and both color schemes.</platform>
<platform name="desktop app" when="Electron, Tauri or another desktop shell">Load its web content through `quality-audit.sh` when it serves HTML, then check keyboard shortcuts, focus order across windows, title bar and window resizing from 1024 px to ultrawide, and the platform conventions in the apple-guidelines and material-fluent-carbon packs. Name the native checks you could not run.</platform>
<platform name="mobile app" when="React Native, Expo, Flutter, SwiftUI or Compose">Static checks do not apply. Review touch targets (44 pt iOS, 48 dp Android), safe areas, dynamic type up to the largest size, screen reader labels and contrast against the platform packs, and recommend Xcode Accessibility Inspector or Android Accessibility Scanner for the checks that need a device.</platform>
</platforms>

<process>
<step n="1">Identify the surface, its platform from <platforms>, and the running URL. Start the project's dev or preview server yourself when it is documented; prefer a production build, because dev servers distort performance.</step>
<step n="2">Measure first: `bash ${CLAUDE_PLUGIN_ROOT}/scripts/quality-audit.sh --project <absolute path> --url <url> [--form-factors mobile,desktop] [--name before]`. Lighthouse runs when it resolves from the project, the plugin data folder or PATH; otherwise Playwright measures LCP, CLS, TBT, FCP, weight, overflow and tap targets with mobile throttling; static checks always run.</step>
<step n="3">Rank failures by user impact: blocked access and indexing first (missing names, zoom blocked, noindex, no viewport), then Core Web Vitals, then the rest.</step>
<step n="4">Fix in the project's code, smallest correct change each: semantic elements over ARIA, width and height or aspect-ratio on media, `loading="lazy"` below the fold and `fetchpriority="high"` on the LCP image, defer or module scripts, preconnect to critical origins, `font-display: swap` with a metric-matched fallback, modern image formats, unique title and description per route, canonical, Open Graph, JSON-LD that parses, one h1 and ordered headings.</step>
<step n="5">Re-measure with the same command and a new `--name`, then compare before and after per category and form factor.</step>
<step n="6">Repeat until every category reaches 100 where Lighthouse runs, or every static check passes and every lab metric is rated good, or until what remains needs a decision outside the code (third-party script, hosting, content). Say which.</step>
<step n="7">Run zanker-accessibility-audit for keyboard and screen reader behavior that automation cannot prove.</step>
</process>

<deliverables>
<deliverable>Before and after reports per form factor</deliverable>
<deliverable>Fixes applied, each tied to the check it resolves</deliverable>
<deliverable>Remaining issues with owner and reason</deliverable>
</deliverables>

<acceptance_gates>
<gate>Scores and metrics come from a run in this session, before and after</gate>
<gate>Mobile and desktop are both measured, or the omission is stated</gate>
<gate>No fix lowers another category</gate>
<gate>Every claim of a check that ran is backed by evidence you can point to.</gate>
</acceptance_gates>

<fallback>
Without Node.js, review the HTML and the source against the same checks by reading them, and report every
metric as not measured.
</fallback>

<invariants>
<invariant>Static scores are Zanker's checks; only a Lighthouse run produces Lighthouse scores. Never present one as the other.</invariant>
<invariant>Automation covers part of WCAG; never claim full conformance from it.</invariant>
<invariant>Code and project design system remain implementation source of truth.</invariant>
<invariant>Do not invent product research, visual-test outcomes or browser screenshots.</invariant>
</invariants>

<resources>
This skill lives at `${CLAUDE_PLUGIN_ROOT}/skills/zanker-web-quality/SKILL.md`. Claude Code substitutes
`${CLAUDE_PLUGIN_ROOT}` with the real install path when it loads this file, so use these paths
literally. Scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/` (PowerShell twins in `scripts/windows/`)
and always take `--project <absolute path>` pointing at the user's repository. On Cursor the
variable is `${CURSOR_PLUGIN_ROOT}`. There is no global Zanker CLI.
<contracts>
<rule>Apply `${CLAUDE_PLUGIN_ROOT}/rules/zanker.mdc` (anti-slop, existing system first, evidence). The agent already carries that rule. Do not paste it again, and do not paste all 130 knowledge rules into context.</rule>
</contracts>
</resources>

</skill>
