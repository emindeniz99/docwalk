# Feature gaps

A survey of what other Markdown and slide tools offer that docwalk does not,
checked on 2026-11-06 against `main` plus the code-highlighting branch
(decision 76), and re-checked on 2026-12-10 against `main` at 0543771
(decision rows up to 200). It complements [`prior-art.md`](./prior-art.md),
which chose the architecture. Candidates that docwalk takes on move to
[`ROADMAP.md`](../ROADMAP.md) and get a decision row before code.

## How this list was made

1. Start from the tools [`prior-art.md`](./prior-art.md) already covered,
   and add 2025–2026 tools found by search (presenterm, margo, md2slides
   and AI deck makers).
2. Read each tool's feature docs, README or source. A feature counts only
   when a page or a line of code shows it; the rest is marked unverified
   at the end of this file.
3. Check docwalk's own source for each feature before calling it a gap, so
   nothing it already has is listed (the next section).
4. Rate each gap for docwalk's audience (a team walking through a design
   document), estimate the effort, and test it against the project rules
   in [`AGENTS.md`](../AGENTS.md), above all rule 1: syntax GitHub does not
   render is rejected unless it degrades to clean text.

## Re-check

Repeat the survey before choosing a new batch of features, or every three
months, whichever comes first. Re-verify the unverified items at the end
first. Sources to read again:

- Presentation tools: [Slidev features](https://sli.dev/features/),
  [Marp CLI](https://github.com/marp-team/marp-cli) and
  [Marpit](https://github.com/marp-team/marpit/tree/main/docs),
  [reveal.js](https://revealjs.com/) and its releases,
  [Quarto reveal.js](https://quarto.org/docs/presentations/revealjs/),
  [presenterm](https://github.com/mfontanini/presenterm),
  [deckrun](https://github.com/arpitbbhayani/deckrun),
  [Slidekick](https://github.com/chraltro/slidekick),
  [md2slides](https://github.com/wenlanstudio/md2slides) (404 on 2026-12-10),
  [margo](https://github.com/jjanuszczak/margo).
- What GitHub renders, since rule 1 follows it:
  [basic formatting](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax),
  [math](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions)
  and
  [diagrams](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams).
  A new GitHub-native syntax is a fidelity gap for docwalk.
- The libraries docwalk is built on, for features worth adopting:
  [Mermaid releases](https://github.com/mermaid-js/mermaid/releases),
  [Shiki](https://shiki.style/), [drauu](https://github.com/antfu/drauu),
  [Excalidraw](https://github.com/excalidraw/excalidraw/releases).

## Already in docwalk (confirmed in source)

Reveal.js progress bar (`progress: true`), blackout/pause (B, `.`), arrows; elapsed timer and clock in
the presenter window; QR codes for remote and follow links; phone laser to the presenter screen;
pen, laser, arrow, eraser with per-slide undo; command palette that jumps by **slide title**;
idle-hiding chrome (decision 75); Shiki colours (colour only, no line highlighting).

Built since 2026-11-06, each from a row of this file: speaker notes (79, 121) and a printed handout
with notes (114); countdown, pacing bar and wake lock (80, 112); full-text slide search (81, 116, 123);
focus view for code, tables and images with line marks (87, 127, 129); mirrored laser, marks and focus
views (88, 106); chosen sections in the URL (100); math and emoji shortcodes (101); saved marks in
IndexedDB, included in exports (105); diagram tour (109); whiteboard, rectangle, ellipse and stylus
input (110); `docwalk-check` for CI (180, 192); page numbers, title footer and outline-friendly
exports (181, 195); agenda slide and section progress (183, 194); `next_slide` and `previous_slide`
in `docwalk-mcp` (179). Map mode (136, 174) is docwalk's own and has no row here.

Confirmed **absent** on 2026-12-10: transitions (`transition: "none"` in `src/deck/Deck.tsx`); idle
cursor hiding (wrong: reveal.js hid it over the slide's text after 5 s, decision 210); line numbers in code (ROADMAP, focus view);
highlighter and plain line tools (`AnnotationMode` in `src/annotate/types.ts`); a follower switching to
the document view (a follow screen has no view switch, decision 113; the follow map lets it roam);
PPTX export; comments on a text range (comments anchor to headings and Mermaid nodes, decision 55).

## 1. Candidate features docwalk lacks

Value is for docwalk's audience: a team walking through a technical design doc.
Effort: S = days, M = 1-2 weeks, L = more. "Rule" names conflicts with `AGENTS.md` rules
(1 Markdown is the API, 3 no shrink, 5 hostile input, 6 static build alone, 8 no outbound calls).
Rows marked **new** come from the re-check of 2026-12-10.

### Presenting and pacing

| Feature                                                                                  | Who has it                                                                                                                               | Value                                                                                 | Effort | Rule check                                                                         |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------- |
| Click markers in notes (notes scroll/highlight per step)                                 | Slidev ([click-marker.md](https://sli.dev/features/click-marker))                                                                        | Low until fragments exist                                                             | S      | OK (inside a comment)                                                              |
| Notes in PDF annotations and in PPTX (**PPTX done**, 207; PDF out, 240)                  | Marp `--pdf-notes`, `--notes` text file, `--pptx` with notes; Quarto `show-notes`                                                        | Low: the printed handout (114) covers notes on paper                                  | S      | OK                                                                                 |
| **Slide tone** (new): a soft tone on each slide change, rising in pitch through the deck | Quarto `slide-tone` ([presenting](https://quarto.org/docs/presentations/revealjs/presenting.html#slide-tone)), requested by a blind user | Medium for blind and low-vision presenters; docwalk targets WCAG 2.2 AA (decision 41) | S      | OK as a viewer setting                                                             |
| Hide idle cursor                                                                         | Slidev ([ui.md](https://sli.dev/guide/ui#hide-idle-cursor))                                                                              | Low                                                                                   | S      | OK; decision 75's idle timer already exists                                        |
| Projector colour filters (invert, contrast, brightness)                                  | Slidev ([ui.md](https://sli.dev/guide/ui#css-filters))                                                                                   | Low                                                                                   | S      | OK                                                                                 |
| **Advance debounce** (new): ignore a second advance within a short window                | Slidev 53.2.0 (opt-in)                                                                                                                   | Low-medium: a clicker that fires twice skips a slide in front of the room             | S      | OK as a viewer setting                                                             |
| **Loop the deck** (**done**, 241): the last slide moves on to the first                  | presenterm (commit of 2026-11-07, "allow cycling through presentation"); reveal.js `loop`                                                | Low: kiosk or lobby screens                                                           | S      | OK as URL state                                                                    |
| Presenter layouts, screen mirror in presenter view                                       | Slidev (3 layouts, `getDisplayMedia` mirror, [ui.md](https://sli.dev/guide/ui#presenter-layouts))                                        | Low                                                                                   | M      | OK                                                                                 |
| Present a workspace folder as one deck (file order = sections)                           | presenterm `<!-- include: -->`; Slidev importing-slides                                                                                  | Medium: ADR folders, multi-file designs                                               | M      | OK as viewer action; include syntax itself is rejected (GitHub does not render it) |
| Slide transitions (fade), View Transitions morph                                         | Marp bespoke ([transitions](https://github.com/marp-team/marp-cli/blob/main/docs/bespoke-transitions/README.md)); reveal; deckrun (5)    | Low for design review                                                                 | S      | OK; respect reduced motion                                                         |
| Record a walkthrough with camera overlay (local file)                                    | Slidev ([recording.md](https://sli.dev/features/recording))                                                                              | Medium: async review for other time zones                                             | M      | OK if the file only saves locally (rule 8)                                         |

### Code, images, tables

| Feature                                                                        | Who has it                                                                                                                                                          | Value                                                                       | Effort                     | Rule check                                                                                                                                             |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Line numbers and a start offset (` ```ts +line_numbers`, `data-ln-start-from`) | presenterm, reveal, Slidev ([code-block-line-numbers.md](https://sli.dev/features/code-block-line-numbers)), Slidekick; Shiki 4.5 `transformerRenderLineNumber`     | Low-medium; ROADMAP lists "code has no line numbers" against the focus view | S                          | Info-string meta: same caveat as below; a viewer toggle in the code focus view needs no syntax                                                         |
| Line highlighting / stepping from the info string ` ```ts {1,3-5\|7} `         | Slidev ([line-highlighting.md](https://sli.dev/features/line-highlighting)); presenterm; reveal `data-line-numbers="1\|2-3"`; Quarto `code-line-numbers`; Slidekick | Medium; the focus view's line marks (87) cover live pointing                | S-M on top of decision 76  | Degrades: CommonMark makes the first info-string word the language. **Unverified** that GitHub ignores the rest; test with a gist before relying on it |
| Shiki magic move between code versions                                         | Slidev ([shiki-magic-move.md](https://sli.dev/features/shiki-magic-move))                                                                                           | Low                                                                         | M                          | Wrapper syntax rejected (see below)                                                                                                                    |
| Image auto-stretch (lone image fills the slide)                                | Quarto `auto-stretch` default; reveal `r-stretch`                                                                                                                   | Medium                                                                      | S                          | OK; docwalk already fits diagrams from the viewBox                                                                                                     |
| Structure-derived two-column layout (short text beside a diagram or image)     | Slidekick picks layouts from content; deckrun image title `"right"`; margo tiled content layouts (commit of 2026-10-30, not read in source)                         | Medium-high: fewer split pages and larger diagrams                          | M-L (pagination interplay) | OK when automatic; Slidekick `<!-- layout: -->` would degrade too                                                                                      |

### Drawing, pointing, collaboration

| Feature                                                                   | Who has it                                                                                                                                 | Value                                                                         | Effort | Rule check                                          |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ------ | --------------------------------------------------- |
| Highlighter and plain line                                                | drauu supports line ([README](https://github.com/antfu/drauu)); Slidev builds on drauu (shapes in its toolbar unverified)                  | Medium: rectangle and ellipse exist (110), a marker stroke over text does not | S      | OK                                                  |
| Select text to highlight or comment on it                                 | deckrun (session-only highlights and comments)                                                                                             | Medium: extends comments beyond headings and nodes                            | M      | OK; needs a text-range anchor in the comment schema |
| Richer MCP tools: read and add comments, point at a slide element or node | Slidev MCP (8 tools: read, update slide and note, insert, remove, move, go to; over HTTP or stdio, [mcp.md](https://sli.dev/features/mcp)) | Medium; `get_document` already returns notes, since they live in the document | S-M    | OK within decision 59 consent                       |

### Export and Markdown fidelity

| Feature                                         | Who has it                                                                                                                                                                                | Value                                                  | Effort                    | Rule check                                                                                            |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------- |
| PPTX export (images plus notes; editable later) | Slidev (image PPTX in the browser; editable PPTX with native shapes and text since 52.20.0); Marp `--pptx`, `--pptx-editable` still experimental and needs LibreOffice; margo desktop app | Medium: teams paste slides into company decks          | M (image PPTX in-browser) | OK; no server needed                                                                                  |
| Page numbers on PNG exports                     | Marp `--images` numbers the files only                                                                                                                                                    | Low; ROADMAP "Next up" 3 item 2 leaves it to the owner | S                         | OK                                                                                                    |
| GeoJSON, TopoJSON and STL fences                | GitHub ([docs](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams))                                                              | Low                                                    | L                         | Map tiles are outbound calls (rule 8); STL needs three.js. Defer                                      |
| Themes / dark slide                             | Marp, Slidev (switchable colour schemes in 53.2.0), deckrun (19), Slidekick (17), reveal                                                                                                  | Low-medium (a dark slide for dim rooms)                | M                         | Decision 49 chose one look; needs a new row                                                           |
| Live code runners                               | Slidev Monaco runner; presenterm `+exec` (`quiet` option, commit of 2026-11-24); MPE code chunks                                                                                          | Low for design docs                                    | L                         | Rule 5: running document code is hostile input. Reject                                                |
| Embeds (YouTube, tweets, iframes)               | deckrun raw `<iframe>`; reveal backgrounds and preview links; Quarto preview links                                                                                                        | Low                                                    | M                         | GitHub strips iframes (rule 1); third-party loads (rule 8). Reject; at most a click-to-load link card |
| AI deck generation (Gamma-style)                | Gamma and alternatives, Presenton; margo's local assistant prompts                                                                                                                        | Low: the doc already exists                            | L                         | Hosted model calls conflict with rule 8; the MCP route already covers agents                          |
| Auto-fit text (`<!-- fit -->`, `r-fit-text`)    | Marp, reveal; Quarto `.smaller`                                                                                                                                                           | Low                                                    | S                         | Rule 3 forbids shrinking; enlarging a cover title is the only safe use                                |

### Rejected by rule 1 (custom syntax that does not degrade on GitHub)

- Slidev `v-click`, `<v-clicks>` (stepping into tables and nested lists since 53.2.0), `v-mark`, layouts, `<Toc>`, ` ````md magic-move ` wrapper, Comark `::code-group`: components or wrappers show as raw text or code on GitHub.
- Quarto/Pandoc fenced divs (`::: notes`, `::: {.incremental}`, `:::: {.columns}`, `. . .`) and slide classes (`{.smaller}`, `{.scrollable}`): visible as text on GitHub.
- reveal.js / HedgeDoc `Note:` paragraphs and `<!-- .slide: data-… -->` (the comment degrades, but per-slide backgrounds are presentation state that rule 1 puts in the viewer).
- deckrun `{reveal}` suffix: shows as literal text on GitHub.
- Obsidian wiki links and `![[embeds]]`; MPE `<!-- slide -->` separators (degrade, but docwalk splits on structure, so they add nothing).

These degrade gracefully and are acceptable if wanted: HTML comments (notes, `<!-- pause -->`, `<!-- skip -->`), Marpit's
fragmented lists (`*` bullets and `1)` numbering render exactly like other lists on GitHub,
[fragmented-list.md](https://github.com/marp-team/marpit/blob/main/docs/fragmented-list.md)), and info-string meta (unverified, see above).
Step-through list reveals can also be a pure viewer toggle with no syntax.

## 2. Candidates ranked (re-check of 2026-12-10)

The ten features this list ranked on 2026-11-06 are built (ROADMAP "Next up" 3), and so are three
from its next tier: the CI overflow check (180), page numbers and bookmarks in exports (181) and the
agenda slide (183). The owner picks the next round; this order is the survey's reading of value,
effort and rule fit.

1. **Structure-derived two-column layout.** The highest value left: a short paragraph beside a diagram keeps the diagram large and saves a split page. It touches pagination, so it costs the most here.
2. **Line numbers in the code focus view.** A viewer toggle needs no syntax and answers "line 14 of what?" during a walkthrough. Info-string meta waits for the GitHub check.
3. **Highlighter and plain line.** drauu draws lines already; a marker stroke over text is the mark reviewers reach for first.
4. **Comments on selected text.** Reviews comment on sentences, not only on headings and nodes. Needs a text-range anchor that survives edits, like decision 96's node signature.
5. **Image PPTX export.** Teams still paste slides into company decks. Slidev now makes editable PPTX too; an image deck with notes is the cheap first step.
6. **Slide tone.** Small, and it serves a blind or low-vision presenter, whom the WCAG target covers.
7. **Richer MCP tools.** Comments and pointing at a node for agents; Slidev's MCP covers notes and reordering, and runs over stdio.
8. **Present a workspace folder as one deck.** ADR folders and multi-file designs, as a viewer action with no include syntax.
9. **Local walkthrough recording.** Async review for other time zones; the file stays on the machine. Built without the camera overlay on 2026-12-24 (decision 219, `feat/recording`).
10. **Presenter polish:** hide the idle cursor, projector colour filters and an advance debounce, a day's work each.

Next tier: transitions with reduced motion; image auto-stretch; a dark slide (needs a row against
decision 49); numbers on PNG exports. Built from this tier on 2026-12-24: loop the deck (241). Notes in
PDF annotations are out (240).

## 3. Where docwalk is already ahead of all of them

- **Honest overflow plus semantic pagination** after real render (fonts, Mermaid, images), and a CI check of it (`docwalk-check`). md2slides, the only other tool that measured and split, returned 404 on 2026-12-10; margo's commits of 2026-10-04 add overflow validation and proposed splits (commit titles only, not read in source). Quarto still answers overflow with `.smaller` or `.scrollable`, the rest clip, scroll or shrink, and deckrun's lint is textual.
- **Unmodified GitHub Markdown in**, with Pandoc's slide-level rule, GitHub anchors and `<a name>` anchors, alerts, per-slide footnotes, math and emoji. Slidev, deckrun, HedgeDoc and Marp need `---` or directives; Quarto needs a compile.
- **Full Mermaid in strict mode** with zoom, pan, pen inside the diagram transform, a diagram tour, node-level comments and Excalidraw conversion. Marp v5 covers 6 diagram types; deckrun runs Mermaid `loose` with no sanitizer.
- **End-to-end encrypted remote and follow** with signed state, and marks and focus views mirrored to followers. Slidev `--remote` exposes the dev server; md2slides broadcast over LAN SSE with no access control; Quarto multiplex uses a hosted server.
- **Browser-only static app, offline PWA, no install, no account.** Slidev's PWA is opt-in on a Node build; Marp, presenterm and margo are CLIs or desktop apps.
- **Hostile-input posture** (double sanitizer, Mermaid pre-pass, image gate, CSP). Slidekick uses a denylist sanitizer.
- **Agent edits with E2E and presenter consent.** Slidev's MCP is an unauthenticated local HTTP endpoint on the dev server, or a stdio server that writes the files directly.
- Section-addressed links that survive edits, a local-folder workspace with live reload, map mode, and an en/tr UI.

## Notes on evidence

- Verified by reading docs or source on 2026-11-06: Slidev feature docs (shallow clone), presenterm docs, Marp CLI README,
  Marpit docs, reveal.js code, lightbox and scroll-view pages, Quarto revealjs pages, deckrun, Slidekick and margo READMEs,
  md2slides repo page, HedgeDoc slide options, MPE presentation doc, GitHub docs (math, diagrams, comments, emoji).
- Read again on 2026-12-10. GitHub's release pages show no year; the dates below read as 2026 from the release order.
  - Slidev: the features index (44 features, site v53.2.1), drawing, timer, MCP and UI guide pages, and the releases page.
    Since 2026-11-06: 53.2.0 (27 Nov: switchable colour schemes, `v-click` stepping into tables and nested lists, an
    opt-in advance debounce, Google Slides present keys toggle full screen) and 53.2.1 (29 Nov, a build fix). Missed on
    2026-11-06: editable PPTX with native shapes and text (52.20.0, 16 Sep), and an MCP server that also runs over stdio.
  - Marp CLI: README and releases. Newest release 4.5.1 (6 Sep); nothing since 2026-11-06. `--pptx-editable` is still
    experimental and needs LibreOffice. Marpit: docs folder and releases, newest 3.2.3 (4 Sep); nothing since.
  - reveal.js: home, plugins and lightbox pages, and releases. Newest release 6.0.2 (10 Sep), the version docwalk
    pins; nothing since. The plugins page documents the search plugin (Ctrl+Shift+F).
  - Quarto: revealjs, presenting and advanced pages, the download page and the 1.11 changelog. Newest release 1.11.9
    (30 Oct); the download page's 1.12 notes are empty. 1.11 is mostly accessibility work in revealjs (Mermaid
    `fig-alt`, focus kept on the current slide, no announcement of unrevealed content). Slide tone is older; the
    2026-11-06 survey missed it.
  - presenterm: releases (newest 0.16.1, 20 Feb) and `master` commits. Since 2026-11-06: deck cycling (7 Nov), `quiet`
    for executors (24 Nov), docs on other Mermaid renderers (16 and 17 Nov).
  - deckrun: README and commits; newest commit 2026-09-02, nothing since. Slidekick: README and commits; newest
    commit 2026-07-24, nothing since. margo: README and commits; newest commit 2026-11-03, nothing since. Its README
    now describes a Tauri desktop app with HTML, PDF and PPTX export and an unfinished presenter mode.
  - md2slides: `github.com/wenlanstudio/md2slides` returned 404 twice, minutes apart. Removed, renamed or private;
    not known which.
  - GitHub docs: basic formatting, math and diagrams. No new syntax for Markdown files. Colour swatches for
    `` `#RRGGBB` ``, `rgb()` and `hsl()` render only in issues, pull requests and discussions, so files lose nothing.
    The page lists `<picture>` and `<a name>` anchors; docwalk handles both (`src/render/toHtml.ts`,
    `src/render/fragments.ts`).
  - Mermaid: releases. docwalk pins 12.3.0 (3 Nov). Since then: 12.4.0 (27 Nov: `agentflow`, a grid layout, a beta
    `layered` layout) and 12.4.1 (1 Dec), which fixes state, flowchart, ER and class diagrams hanging when a container
    nests inside itself or a class shares its namespace's name. Nobody has tried that hang in docwalk yet.
  - Shiki: site (v4.6.1) and releases. docwalk pins 4.6.0 (2 Nov). 4.6.1 (7 Dec) adds `onFallback` to the rehype
    plugin, which docwalk does not use.
  - drauu: README and releases. Newest release 1.0.0 (13 Jan), the version docwalk pins. Excalidraw: newest release
    0.18.1 (21 Apr), the version docwalk pins.
- Settled on 2026-12-10: Chrome writes no PDF bookmarks from its print dialog; only headless printing with
  `--generate-pdf-document-outline` does (decision 181). Followers cannot switch to the document view (decision 113).
  The reveal.js search plugin exists (plugins page).
- Still not verified: GitHub ignoring info-string meta (needs a gist, and this re-check wrote nothing on GitHub); Slidev
  drawing shapes in its toolbar (its drawing page names none); Touying outline and handout (not among the sources).
- Obsidian Slides Extended, Paged.js and Spectacle added nothing beyond the rows above. 2026 AI deck tools are hosted SaaS.
