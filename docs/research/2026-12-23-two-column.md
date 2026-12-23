# Text beside a diagram: prototype and measurements (2026-12-23)

Evidence for decision 203. The prototype patches three lines of
`src/deck/paginate.ts` while Vite serves it; nothing under `src/` changed.
Branch `feat/two-column`.

## Result

Build it, for diagrams only. In five invented design documents (41 pages, 14
diagrams) it lays 7 pages side by side, saves 1 page and cuts the diagrams
marked "too small to read" from 7 to 2. The bundled sample gains little: 1 of
its 52 pages changes, because its diagrams are wide or stand alone.

| Document              | Pages today | With columns | Side by side | Too small, today | Too small, columns |
| --------------------- | ----------- | ------------ | ------------ | ---------------- | ------------------ |
| adr-queue             | 6           | 6            | 0            | 0                | 0                  |
| architecture-overview | 9           | 8            | 2            | 1                | 0                  |
| feature-design        | 10          | 10           | 3            | 3                | 0                  |
| postmortem            | 8           | 8            | 0            | 1                | 1                  |
| rfc-rate-limits       | 8           | 8            | 2            | 2                | 1                  |
| Bundled sample        | 52          | 51           | 1            | 4                | 4                  |

I wrote the five documents before the first run and changed one line since (an
image link). They are short documents by one author; a team's own may differ.
Firefox and WebKit chose the same pages and page counts as Chromium in all
six.

## Before and after

"Status rules" (architecture-overview): two pages become one, and the diagram
grows from 0.72 to 0.98 of its natural size.

| Before, page 1                                               | Before, page 2                                               | After                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------- |
| ![](./2026-12-23-two-column/shots/status-rules-before-1.png) | ![](./2026-12-23-two-column/shots/status-rules-before-2.png) | ![](./2026-12-23-two-column/shots/status-rules-after-1.png) |

"A refused request" (rfc-rate-limits): one page both ways, 0.57 to 0.78, and
the note goes away.

| Before                                                            | After                                                            |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| ![](./2026-12-23-two-column/shots/a-refused-request-before-1.png) | ![](./2026-12-23-two-column/shots/a-refused-request-after-1.png) |

"E. A dense diagram" (the sample's one change): 0.38 to 0.45, still too small.

| Before, page 5                                                | Before, page 6                                                | After                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| ![](./2026-12-23-two-column/shots/dense-diagram-before-5.png) | ![](./2026-12-23-two-column/shots/dense-diagram-before-6.png) | ![](./2026-12-23-two-column/shots/dense-diagram-after-5.png) |

## The two numbers in the rule

- **Half the width.** Limits of 50% and 55% gave the same pages. At 60% one
  more page went ("Containers", a list beside a wide flowchart), with a text
  column of 413 px, about 30 characters a line.
- **A fifth larger.** Thresholds of 1.1 and 1.2 gave the same pages in all six
  documents. A diagram held back by its height grows by 24% to 36% beside its
  text, so 1.2 keeps those and leaves a slide alone for less.

## Traps the prototype hit

1. **The "too small" note.** The probe still shows the note of the one-column
   try, and the note takes about 44 px from the body. Measured with it, the
   user-flow diagram stopped at 0.60 and kept its note; without it, 0.66.
2. **Margins in a grid.** An H2 and an H3 above the text collapse their margins
   in a block and do not in a grid. With the title measured before the grid
   was on, 21 of 2,000 random slides clipped their diagram. The body check
   missed it, because a figure stretched to a shorter row hides its own
   overflow (rule 4). The figure needs `align-self: start`, and the title has
   to be measured in the grid.
3. **Saved marks.** A mark drawn on "Data model" in one column came back when
   the slide had columns, over other content: the text and so the fingerprint
   were the same. The fingerprint must hold the layout.

## Found while building it

- **Charts drawn to the window.** Mermaid makes a Gantt chart as wide as the
  page and a C4 chart as wide as the screen. The same Gantt source measured
  390, 1000, 1440 and 2560 px in windows of those widths, and a C4 chart 516
  to 1464 px; the other 20 types kept one width. A phone would set such a chart beside its text while
  the presenter's screen would not, so both stay in one column. Their size, and
  so a page break near them, already differs between screens today.
- **A long word.** An identifier wider than the text column ran over the
  diagram, and the body check saw nothing, because the word ended inside the
  body. The code checks each text block's own width.
- **The tour's edges.** docwalk keeps a diagram's edges by its host element,
  and a page that pagination builds holds copies. The copies had no edges, on
  split slides already, so the diagram tour linked nothing there.

The code gives the page counts and scales of the table above. It lives in
`src/deck/columns.ts`; `e2e/columns.spec.ts` runs what "In the app" below only
read: a portrait phone, the map, comment markers and the tour
(`e2e/check.spec.ts` has `docwalk-check`). Pagination alone, median of 20 on a
shared machine (load average 7), two runs: the sample took 138 and 153 ms in
one column, 138 and 146 ms with columns; 40 sections with a diagram in each
took 157 and 159 ms, 211 and 210 ms with columns.

The production build with and without columns, opened in turn on the same
machine (Chromium, load average 0.6 to 3.4, medians of 21 runs each): the
sample opened in 2757 ms against 2854 ms and repaginated in 442 ms against
455 ms. The spread between runs was over 1000 ms, so that is no difference. Both
stay over decision 43's 1500 and 300 ms, as they were before.

## Properties

`--check` lays out 2,000 random slides (paragraphs, lists, sub-headings,
tables, footnotes, one diagram of 80 to 1,600 px a side) both ways. With the
traps fixed, 0 failures on each engine: the tokens and the diagram come once
and in order, no slide has more pages, no diagram is smaller, no page newly
overflows. Chromium laid 844 pages side by side and saved 446 pages; Firefox
846 and 453, WebKit 846 and 452. Two engines in one room can therefore
disagree on a borderline slide, as they already can on a page break.

## Cost

Pagination and the overflow notes, median of 20 interleaved runs, on a shared
4-core machine with a load average above 20:

| Document                         | Today  | With columns |
| -------------------------------- | ------ | ------------ |
| 40 sections, a diagram in each   | 854 ms | 926 ms       |
| Bundled sample, 1 page qualifies | 557 ms | 561 ms       |

Before the width check came ahead of the first layout, the 40-section document
cost 25 to 290 ms more over six runs. An idle machine was not available, so
the 300 ms repaginate budget (43) is unchecked.

## In the app

`app.mjs` runs the prototype inside the app (Chromium):

- `#status-rules/2` opens `status-rules/1` once the section has one page; so
  does the second page of a part without a heading.
- The HTML export, the overview and the presenter window place the text and
  the diagram at the same slide coordinates as the deck. The PNG export shows
  the columns too.
- The body's children stay `H2, P, UL, FIGURE`. The focus view opens.

From reading, not run: a phone or a portrait screen scales the same 1280 by
720 slide; the map and document mode never call `paginateSlide`; comment
markers sit beside headings, which keep the full width; the tour lives in the
focus view; `docwalk-check` reads the app's own notes and gets fewer. Grid
columns follow the text direction, so a right-to-left slide would mirror them.

A sentence such as "the diagram below" now points beside itself. None of the
six documents has one next to a page that changed.

## A second gain, outside this row

A diagram alone on its page, or under one line of text, still stops at 60% of
the height. Growing it into the free height, in one column, would enlarge 4 of
the sample's 7 diagrams by more than a fifth (columns: 1) and 3 of the 14 in
the fixtures (columns: 7). It is the smaller change, and it helps other
slides: with both, 1 of the 14 stays too small. It would need the same
fingerprint change. The `grown` figures in the script's output are computed
from the free height, not laid out.

## Running it

```sh
export PLAYWRIGHT_BROWSERS_PATH=… DOCWALK_E2E_PORT=…
mise exec -- node docs/research/2026-12-23-two-column/run.mjs --check --time
ENGINE=webkit mise exec -- node docs/research/2026-12-23-two-column/run.mjs
mise exec -- node docs/research/2026-12-23-two-column/app.mjs
```

`--shots` writes every changed slide to `shots/`; the eight files kept here
were renamed. The hooks name lines of `paginate.ts` as of ce5c220 and stop
with an error once those lines change.
