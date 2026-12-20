---
name: zanker-pattern-research
description: Research live, non-generic ways to build a component or interaction (navigation, hero, cards, pricing, forms, text effects, galleries, transitions) from a seed catalog and web search of Codrops, Awwwards, Godly and craft sources. Use for component ideas or when a pattern is open.
metadata:
  author: zanker
  version: "1.2.0"
---

<skill name="zanker-pattern-research">

<purpose>
Pattern Research. Find two or three real, buildable, distinctive ways to make a component, grounded in
live examples instead of the first idea that comes to mind.

<why_this_matters>
The first idea for a navigation or a hero is the most common one, which is why generated interfaces look
alike. A ten-minute look at how strong studios solved the same problem moves the result from average to
considered, and every idea comes with a source that can be studied.
</why_this_matters>
</purpose>

<when_to_use>
<triggers>
<trigger>ideas for a component or interaction</trigger>
<trigger>non-generic navigation, menu, hero, cards or pricing</trigger>
<trigger>how do good sites do this</trigger>
<trigger>component pattern is still open</trigger>
</triggers>
<not_for>
Not when the user already sent a reference to reproduce (zanker-visual-cloning), or when the design system
already defines the component (use it).
</not_for>
</when_to_use>

<knowledge>
Read `${CLAUDE_PLUGIN_ROOT}/knowledge/index.json` first, then load from
`${CLAUDE_PLUGIN_ROOT}/knowledge/` only the packs named below.

<pack>components-states</pack>
<pack>navigation-data</pack>
<pack>motion-design</pack>
<pack>web-design</pack>
</knowledge>

<search_tools>
Use the first tool that works in this host, and say which one ran.
<tool rank="1" name="SearXNG MCP">When connected, for private meta-search.</tool>
<tool rank="2" name="host web search">The harness search tool (WebSearch or equivalent).</tool>
<tool rank="3" name="page reader">A fetch or Firecrawl-style reader for the result pages; never for pages behind login.</tool>
<tool rank="4" name="capture-reference.sh">For the chosen live example, to study its real CSS and motion.</tool>
</search_tools>

<process>
<step n="1">Seed: `bash ${CLAUDE_PLUGIN_ROOT}/scripts/pattern-search.sh --query "<component or effect>"`. Read the ideas, the sources best suited to this component and the ready web queries.</step>
<step n="2">Filter the seeds by the product: its voice, content shape, platform and design system. Drop ideas that fight the content or the accessibility requirements.</step>
<step n="3">Search the web with the queries plus the product's specifics (industry, density, platform). Open the strongest results and collect at least five live examples with URL, what they do, and why it is not generic.</step>
<step n="4">Reject results that are themselves slop: template galleries of glowing gradient cards, effects with no purpose, concepts that ignore real content.</step>
<step n="5">Choose two or three directions, each with its source URL, technique, motion parameters if visible, accessibility notes and the pitfall to avoid. When the user wants it built and the direction is clear, pick one and say why.</step>
<step n="6">For the chosen direction, run zanker-visual-cloning on the live example when its exact behavior matters, or zanker-component-design or zanker-motion-design to build it in the project's stack.</step>
</process>

<deliverables>
<deliverable>Two or three directions with source URLs and techniques</deliverable>
<deliverable>The chosen direction and its rationale</deliverable>
<deliverable>Handoff to the implementing skill</deliverable>
</deliverables>

<acceptance_gates>
<gate>Every direction cites a live source that was actually opened in this session</gate>
<gate>Every direction states its accessibility and reduced-motion behavior</gate>
<gate>Every claim of a check that ran is backed by evidence you can point to.</gate>
</acceptance_gates>

<fallback>
Without web access, use the catalog ideas and the source list, say that no live search ran, and mark the
directions as unverified.
</fallback>

<invariants>
<invariant>Ideas are studied and rebuilt, never copied with their code or assets.</invariant>
<invariant>Never invent a URL, a site or what a site does; cite only what was opened.</invariant>
<invariant>Code and project design system remain implementation source of truth.</invariant>
<invariant>Do not invent product research, visual-test outcomes or browser screenshots.</invariant>
</invariants>

<resources>
This skill lives at `${CLAUDE_PLUGIN_ROOT}/skills/zanker-pattern-research/SKILL.md`. The seed catalog is
`${CLAUDE_PLUGIN_ROOT}/references/pattern-ideas.json`. Claude Code substitutes `${CLAUDE_PLUGIN_ROOT}`
with the real install path when it loads this file, so use these paths literally. Scripts are at
`${CLAUDE_PLUGIN_ROOT}/scripts/` (PowerShell twins in `scripts/windows/`) and always take
`--project <absolute path>` pointing at the user's repository. On Cursor the variable is
`${CURSOR_PLUGIN_ROOT}`. There is no global Zanker CLI.
<contracts>
<rule>Apply `${CLAUDE_PLUGIN_ROOT}/rules/zanker.mdc` (anti-slop, existing system first, evidence). The agent already carries that rule. Do not paste it again, and do not paste all 130 knowledge rules into context.</rule>
</contracts>
</resources>

</skill>
