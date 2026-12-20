# Changelog

Notable changes to Zanker. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

For a plugin whose output is prose a model reads, a breaking change is one that changes what the
agent does, not only one that changes a function signature. A reworded `<process>` phase that
reorders the work is a minor at least.

## [Unreleased]

Nothing yet.

## [1.2.1] - 2026-12-20

### Fixed

- Optional dependencies (Playwright, Lighthouse, axe-core, sharp) now resolve from the plugin data folder
  even when the host does not pass `CLAUDE_PLUGIN_DATA`, which is the case for commands the agent runs.
  Every script shares one lookup: project, working directory, plugin data folder.
- `a11y-outline` crashed as soon as Playwright was installed, because it looked Playwright up with no
  search roots.
- Reference capture stored a redirected page twice and ran an unneeded HTTP fetch after the browser
  visit; the requested URL is now an alias of the page the browser landed on.
- Demo recording in the mobile and vertical frames filled only a quarter of the video and padded the
  rest with gray. Playwright records in CSS pixels and never scales a frame up, so the recording now
  uses the viewport size and FFmpeg brings it to device pixels, with a note in `demo.json`.
- Lighthouse runs on Playwright's Chromium when `CHROME_PATH` is not set.
- The "axe not installed" test no longer depends on what is installed on the machine running it.

## [1.2.0] - 2026-12-20

### Added

- `use-zanker` entry skill: a context router in XML (`<context>`, `<when>`, `<chain>`, `<done_when>`) that
  links every step to its exact skill file, script and catalog, plus an atlas of every skill.
- Automatic activation: a local `UserPromptSubmit` hook (`scripts/prompt-router.sh`) suggests
  `use-zanker` when a prompt is clearly UI work and stays silent otherwise.
- `zanker-visual-cloning` with `capture-reference.sh` (wget, Playwright and HTTP completion of one page
  view: static files, DOM, HAR, screenshots, scroll and pointer frames, runtime animation facts),
  `analyze-reference.sh` (tokens, typography, breakpoints, keyframes, easings, scroll-driven rules,
  libraries with version, GLSL shaders, source-map sources, effect entry points with file and line) and
  `compare-reference.sh` (dependency-free PNG diff with similarity and worst regions).
- `zanker-web-quality` with `quality-audit.sh`: accessibility, SEO, performance and best-practice checks
  on mobile and desktop, Lighthouse when installed, Playwright lab metrics otherwise.
- `zanker-anti-slop` with `slop-scan.sh` and `references/slop-rules.json`, following the methods of
  Impeccable (Apache-2.0) and Unslop (MIT); optional `--external` run of both tools.
- `zanker-pattern-research` with `pattern-search.sh` and `references/pattern-ideas.json`: seed ideas,
  research sources and web queries for 19 component families.
- `zanker-demo-production` with `record-demo.sh`: scripted walkthrough recording to MP4, GIF or WebM
  in desktop, laptop, mobile, vertical and square frames; HyperFrames, FFmpeg, json-server and image
  bank guidance.

### Changed

- The agent's role now targets flawless UX/UI across accessibility, SEO, performance and best practices
  on web, desktop and mobile; every new or changed screen ends with the anti-slop and quality gates.
- A reference meant to be reproduced routes to `zanker-visual-cloning`; one meant as inspiration still
  routes to design intelligence or art direction.
- `zanker-dependency-mocking`, `zanker-scenario-engine` and `zanker-media-generation` cover json-server
  mocks, believable fixture data and licensed images from free image banks.
- `references/` and `vendor/` are declared in the install surface test, which they always shipped in.

## [1.1.0] - 2026-10-23

### Added

- `zanker-design-intelligence` skill and router entry for open visual direction, design systems from
  named sources, and component-catalog work before implementation.
- Local search tools: `design-search.sh` (UI UX Pro Max design-system mode, vendored subset),
  `reference-search.sh` (curated UX/UI reference sites), `component-search.sh` (66-component
  inventory with dependencies), and `motion-search.sh` (motion techniques, direction contract and
  design meter derived from Extreme Motion Design, MIT).
- `inspect` writes `.zanker/page-graph.json` with route landmarks and component imports for
  App Router style layouts.
- Art-direction and related skills: stronger independence when the user supplies reference images
  (Studio gated when a reference image is present).

### Changed

- Agent tooling and generated adapters include the new search scripts; test suite now at 167 tests.
- README honest limits are inlined; the separate `docs/` tree is no longer shipped with the plugin.

### Removed

- `docs/` directory (architecture, limitations, vision, install notes, and related prose).

## [1.0.0] - 2026-10-12

First release.

### Added

- The `zanker` agent: a product aware UX and UI specialist with a nine phase process, from
  classifying the task through grounding in the repository, establishing real content shape, naming
  which decisions are genuinely open, structure before surface, enumerating states, rendering,
  verifying and reporting.
- 33 skills covering diagnosis, building, art direction and critique, design systems, quality gates,
  runtime and fixtures, content, media, motion, and governance. The agent's router reaches every one
  of them, and a test fails if it does not.
- 23 knowledge packs, 130 rules, as JSON the agent reads selectively rather than loading whole.
- Optional Node.js scripts: `inspect.sh` for stack detection, `studio.sh` for presenting visual
  alternatives, `sandbox-prepare.sh` and `sandbox-run.sh` for rendering real components, `audit.sh`
  for multi viewport screenshots in light and dark with optional axe-core, `diagnose.sh` for element
  level evidence, `document.sh` for Visual Spec metadata, and `validate.sh`.
- Cross harness support. The plugin is native to Claude Code and Cursor, and generated adapters under
  `adapters/` carry the same contract to Codex, GitHub Copilot, Kiro and OpenCode. `AGENTS.md` is the
  portable form, kept under the 32 KiB cap Codex applies.
- One repository that is both the marketplace and the plugin it ships, through a marketplace entry
  whose source is the root itself.
- A test suite that enforces the contract instead of describing it: 32 tests over the skill contract,
  the router, path containment, remote URL opt in, sandbox consent, Studio isolation, the Visual Spec
  documentation only rule, adapter sync, version consistency across the 38 places a version appears,
  and prose typography.

### Security

- Loopback only preview server with a 160 bit session token, HTML escaped content and mockups
  confined to an iframe with an empty `sandbox` attribute.
- Path containment that rejects any argument resolving outside the project root, with symlinks
  skipped and the traversal bounded in depth and entry count.
- Executing project code requires an explicit `--allow-execution`, and reaching a non loopback URL
  requires an explicit `--allow-remote`.
- No `bin/` directory and no compiled installer, enforced by a test, since several hosts refuse a
  plugin that ships an executable.

[Unreleased]: https://github.com/gfrancodev/zanker/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/gfrancodev/zanker/releases/tag/v1.1.0
[1.0.0]: https://github.com/gfrancodev/zanker/releases/tag/v1.0.0
