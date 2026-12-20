---
name: zanker-demo-production
description: Produce demo videos, GIFs and composed clips of features: Playwright walkthroughs, HyperFrames, FFmpeg, json-server mock data and licensed images. Use for demos, walkthroughs, launch or social videos, or realistic data and images to present a feature.
metadata:
  author: zanker
  version: "1.2.1"
---

<skill name="zanker-demo-production">

<purpose>
Demo Production. Show a feature working, at its best, in the format the audience watches.

<why_this_matters>
A feature nobody sees in motion is a feature nobody understands. A demo with fake-looking data, a frozen
cursor or a stock photo of a laptop undoes the work of the product it is meant to sell.
</why_this_matters>
</purpose>

<when_to_use>
<triggers>
<trigger>record a demo, walkthrough or GIF of a feature</trigger>
<trigger>launch video, vertical or square social clip</trigger>
<trigger>realistic mock data for a demo or preview</trigger>
<trigger>images for a mockup or showcase</trigger>
</triggers>
<not_for>
Not for animation inside the product itself (zanker-motion-design) or original illustration
(zanker-media-generation).
</not_for>
</when_to_use>

<knowledge>
Read `${CLAUDE_PLUGIN_ROOT}/knowledge/index.json` first, then load from
`${CLAUDE_PLUGIN_ROOT}/knowledge/` only the packs named below.

<pack>motion-design</pack>
<pack>media-production</pack>
<pack>quality-gates</pack>
</knowledge>

<formats>
<format name="walkthrough" when="the real feature must be seen working" tool="record-demo.sh">Scripted Playwright flow over the running app, visible cursor, human pacing, MP4 or GIF through FFmpeg. Frames: desktop, laptop, mobile, vertical (9:16), square.</format>
<format name="composed video" when="titles, captions, several clips, brand intro or a social cut" tool="HyperFrames">HTML, CSS and seekable animation (GSAP, CSS, Lottie, Three.js) rendered to a deterministic MP4. `npx hyperframes init <name>`, `npx hyperframes preview`, `npx hyperframes render`. Needs Node.js 22.19 or newer and FFmpeg; Apache-2.0, HeyGen. Its agent skills install with `npx skills add heygen-com/hyperframes`, which needs approval.</format>
<format name="edit" when="trim, speed, concat, caption burn-in, resize or compress" tool="FFmpeg">Edit the recorded or rendered files; keep H.264, yuv420p and faststart for MP4 so every player accepts it.</format>
<format name="in-product motion" when="the demo is the interface moving" tool="zanker-motion-design">Build the motion in the product, then record it as a walkthrough.</format>
</formats>

<mock_data>
Demos and previews use data that reads as real. Generate a `db.json` with believable names, values and
dates in the product's locale, consistent foreign keys, a few long strings, an empty collection and one
error-shaped record, then serve it with json-server: `npx json-server db.json` serves `http://localhost:3000`
with routes per top-level key, filters as `field:op=value` (eq, ne, lt, lte, gt, gte, in, contains,
startsWith, endsWith), `_sort=-field`, `_page` and `_per_page`, and relations with `_embed`. That is the v1
beta API; v0.17 used `_limit` and `_expand`. Use the project's existing mock layer (MSW, Storybook, fixtures)
first when there is one; json-server is for when there is none. Fetching json-server with npx needs
approval unless the project already has it.
</mock_data>

<image_sources>
Record author, source URL, license and date for every image used.
<source name="Unsplash" url="https://unsplash.com/license">Free commercial use, attribution appreciated. Through the API, hotlink the returned URLs, trigger the download endpoint and attribute the photographer and Unsplash. Do not sell unaltered copies.</source>
<source name="Pexels" url="https://www.pexels.com/license/">Free, attribution not required. No identifiable people in a bad light, no implied endorsement, no use as a trademark.</source>
<source name="Pixabay" url="https://pixabay.com/service/license-summary/">Free, no attribution needed. No standalone resale, no recognizable trademarks or logos used commercially.</source>
<source name="Lorem Picsum" url="https://picsum.photos">Placeholder photos sourced from Unsplash; for wireframes and previews only.</source>
Prefer the product's own screenshots and photography over stock. Never use images of recognizable people
or brands in a way that implies endorsement.
</image_sources>

<process>
<step n="1">Define the story: who watches, where (site, social, sales call), length, aspect ratio, the one moment the feature must show, and the end state.</step>
<step n="2">Prepare the stage: realistic data per <mock_data>, licensed images per <image_sources>, a clean account state, no personal data, browser zoom at 100 percent.</step>
<step n="3">Choose the format from <formats>. Write the walkthrough steps as JSON: actions goto, click, hover, type, press, scroll, wait and waitFor, each with selector, text, key, y, ms or pause.</step>
<step n="4">Record: `bash ${CLAUDE_PLUGIN_ROOT}/scripts/record-demo.sh --project <absolute path> --url <running app> --steps <steps.json> [--frame desktop|laptop|mobile|vertical|square] [--format mp4|gif|webm] [--name <slug>]`.</step>
<step n="5">Watch the output frame by frame at key moments: the first words fully visible, contrast of overlays, every title on screen long enough to read (about 0.3 s per word plus 1 s), no loading flashes, cursor never covering what matters.</step>
<step n="6">Compose or edit when needed with HyperFrames or FFmpeg; add captions for silent autoplay; export the sizes each channel needs.</step>
<step n="7">Deliver the files with their dimensions, duration, the data and image sources used, and how to re-record.</step>
</process>

<deliverables>
<deliverable>Video or GIF files per requested frame</deliverable>
<deliverable>Steps JSON and mock data to re-record</deliverable>
<deliverable>Asset and data provenance list</deliverable>
</deliverables>

<acceptance_gates>
<gate>The output was played back and checked, not only rendered</gate>
<gate>No real personal data appears in any frame</gate>
<gate>Every image has a recorded license</gate>
<gate>Every claim of a check that ran is backed by evidence you can point to.</gate>
</acceptance_gates>

<fallback>
Without Playwright, write the steps JSON and a shot list, and record with the project's own browser
tooling or ask the user to record; without FFmpeg, deliver WebM.
</fallback>

<invariants>
<invariant>Demos show the real product; anything staged is disclosed.</invariant>
<invariant>Installing HyperFrames, json-server or Playwright is a dependency install and needs approval.</invariant>
<invariant>Code and project design system remain implementation source of truth.</invariant>
<invariant>Do not invent product research, visual-test outcomes or browser screenshots.</invariant>
</invariants>

<resources>
This skill lives at `${CLAUDE_PLUGIN_ROOT}/skills/zanker-demo-production/SKILL.md`. Claude Code substitutes
`${CLAUDE_PLUGIN_ROOT}` with the real install path when it loads this file, so use these paths
literally. Scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/` (PowerShell twins in `scripts/windows/`)
and always take `--project <absolute path>` pointing at the user's repository. On Cursor the
variable is `${CURSOR_PLUGIN_ROOT}`. There is no global Zanker CLI.
<contracts>
<rule>Apply `${CLAUDE_PLUGIN_ROOT}/rules/zanker.mdc` (anti-slop, existing system first, evidence). The agent already carries that rule. Do not paste it again, and do not paste all 130 knowledge rules into context.</rule>
</contracts>
</resources>

</skill>
