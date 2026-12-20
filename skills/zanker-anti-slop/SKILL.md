---
name: zanker-anti-slop
description: Detect and remove patterns that make UI look AI-generated (default fonts, purple gradients, glow, blur blobs, eyebrow labels, emoji badges, cliches, removed focus, motion without reduced motion), with Impeccable and Unslop methods built in. Use when UI looks generic or vibecoded, and before shipping generated UI.
metadata:
  author: zanker
  version: "1.2.0"
---

<skill name="zanker-anti-slop">

<purpose>
Anti-Slop. Find every decision that fell through to a default nobody chose, and replace it with one that
belongs to this product.

<why_this_matters>
Generated interfaces converge on the same fonts, gradients, cards and phrases. Users recognize that
sameness instantly and read it as low effort, no matter how much work is behind the product. Removing it
is the cheapest credibility a product can buy.
</why_this_matters>
</purpose>

<when_to_use>
<triggers>
<trigger>looks AI-generated, vibecoded, generic or template</trigger>
<trigger>unslop, polish, make it bolder or quieter</trigger>
<trigger>review generated UI code before shipping</trigger>
<trigger>craft pass on a new screen</trigger>
</triggers>
<not_for>
Not for repainting a product whose design system mandates a flagged pattern: the system wins and the
finding is closed with that reason.
</not_for>
</when_to_use>

<knowledge>
Read `${CLAUDE_PLUGIN_ROOT}/knowledge/index.json` first, then load from
`${CLAUDE_PLUGIN_ROOT}/knowledge/` only the packs named below.

<pack>visual-hierarchy</pack>
<pack>typography</pack>
<pack>color-systems</pack>
<pack>motion-design</pack>
</knowledge>

<pillars>
<pillar name="typography">Default families (Inter, Roboto, Arial, Poppins, Space Grotesk) used without a reason, flat scales, every heading the same weight, overlong measure, untracked or over-tracked uppercase, missing tabular numbers in data.</pillar>
<pillar name="color">Purple, violet or indigo gradients, neon glow, pure black on pure white, muddy grays, low-opacity text, gradient text, colors hard-coded outside tokens, contrast below WCAG AA.</pillar>
<pillar name="layout">Centered three-card grids everywhere, cards nested in cards, uniform spacing and radius, arbitrary off-grid values, everything centered.</pillar>
<pillar name="surface">Glassmorphism on every layer, heavy dark shadows, decorative blur blobs, a rounded icon tile above every heading, stacked ad-hoc shadows.</pillar>
<pillar name="copy">Cliches ("unleash", "seamless", "supercharge", "next level"), hype without numbers, emoji labels and "New" badges with sparkles, em-dash connectors, filler.</pillar>
<pillar name="ux">Clickable divs, missing labels and focus rings, positive tabindex, `transition: all`, small targets, missing empty, error and loading states.</pillar>
<pillar name="motion">Pulsing and bouncing decoration, scattered micro-animations instead of one orchestrated entrance, no prefers-reduced-motion path.</pillar>
</pillars>

<moves>
Each move is a deliberate correction. Pick the ones the findings call for; never apply all of them.
<move name="bolder" when="the screen is safe, flat and forgettable">Raise contrast between levels: one larger, heavier headline, one committed color, real imagery.</move>
<move name="quieter" when="everything competes: gradients, glow, badges, motion">Remove effects until one focal point remains; mute secondary color to neutrals.</move>
<move name="distill" when="sections, cards or words exist only to fill space">Cut content that does not serve the user task; merge what repeats.</move>
<move name="colorize" when="the UI is gray and anonymous">Introduce the product palette with a dominant color and a sharp accent through tokens.</move>
<move name="typeset" when="type is default or hierarchy is flat">Choose a specific face, set a modular scale, fix measure, leading and tracking.</move>
<move name="layout" when="spacing and alignment are uniform or arbitrary">Set a spacing scale, vary density on purpose, align to a grid, break symmetry where content asks.</move>
<move name="animate" when="state changes jump or motion is decorative">Animate only state changes, with one entrance choreography and a reduced-motion path.</move>
<move name="delight" when="the product is correct but has no personality">Add one memorable, on-brand detail tied to the user's success moment.</move>
<move name="overdrive" when="the brief asks for an experience (scroll, WebGL, physics)">Hand off to zanker-visual-cloning or zanker-motion-design with a reference.</move>
<move name="polish" when="the screen is done and about to ship">Fix alignment, optical sizing, icon weights, hover and focus states, and copy edges.</move>
<move name="harden" when="only the happy path exists">Add empty, loading, error, overflow, long text and permission states.</move>
<move name="clarify" when="copy is vague or hyped">Rewrite with zanker-content-design: concrete nouns, numbers, the user's words.</move>
<move name="adapt" when="it only works at one width">Run zanker-responsive-audit and fix each breakpoint.</move>
</moves>

<process>
<step n="1">Scan: `bash ${CLAUDE_PLUGIN_ROOT}/scripts/slop-scan.sh --project <absolute path> [--path <folder>] [--name before]`. Read the findings by pillar with file and line.</step>
<step n="2">Look at the render too: run `audit.sh` or open the screenshot, because composition-level slop (sameness of sections, centered everything, decorative imagery) is visible only rendered.</step>
<step n="3">Close findings the design system mandates, with the reason. For the rest, choose moves from <moves> and write a one-line direction before editing.</step>
<step n="4">Apply the moves in the order structure, color and type, surface, copy, motion, states. Prefer tokens over one-off values.</step>
<step n="5">Re-scan with a new `--name` and compare the craft score and findings; render again and critique against the direction.</step>
<step n="6">When the user approved fetching them, add `--external` to also run Impeccable (`npx -y impeccable detect --json`) and Unslop (`npx -y unslop-mcp audit --json --no-fail`) and reconcile their findings with Zanker's.</step>
</process>

<deliverables>
<deliverable>Before and after slop reports</deliverable>
<deliverable>Moves applied, each with the findings it closed</deliverable>
<deliverable>Findings closed by the design system, with reasons</deliverable>
</deliverables>

<acceptance_gates>
<gate>No high-severity finding remains without a stated reason</gate>
<gate>The rendered screen was reviewed, not only the code</gate>
<gate>Every claim of a check that ran is backed by evidence you can point to.</gate>
</acceptance_gates>

<fallback>
Without Node.js, read the source against <pillars> directly and report the scan as not run.
</fallback>

<invariants>
<invariant>The craft score is Zanker's own weighting; never present it as an Impeccable or Unslop score.</invariant>
<invariant>Impeccable (Apache-2.0, Paul Bakaus) and Unslop (MIT, VibeFoundry) are credited as the origin of these methods; no code or rule text of theirs is copied into the plugin.</invariant>
<invariant>Code and project design system remain implementation source of truth.</invariant>
<invariant>Do not invent product research, visual-test outcomes or browser screenshots.</invariant>
</invariants>

<resources>
This skill lives at `${CLAUDE_PLUGIN_ROOT}/skills/zanker-anti-slop/SKILL.md`. The rules are data in
`${CLAUDE_PLUGIN_ROOT}/references/slop-rules.json`. Claude Code substitutes `${CLAUDE_PLUGIN_ROOT}` with
the real install path when it loads this file, so use these paths literally. Scripts are at
`${CLAUDE_PLUGIN_ROOT}/scripts/` (PowerShell twins in `scripts/windows/`) and always take
`--project <absolute path>` pointing at the user's repository. On Cursor the variable is
`${CURSOR_PLUGIN_ROOT}`. There is no global Zanker CLI.
<contracts>
<rule>Apply `${CLAUDE_PLUGIN_ROOT}/rules/zanker.mdc` (anti-slop, existing system first, evidence). The agent already carries that rule. Do not paste it again, and do not paste all 130 knowledge rules into context.</rule>
</contracts>
</resources>

</skill>
