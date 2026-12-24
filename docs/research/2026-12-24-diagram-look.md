# Diagram labels in Inter, and diagrams that fill their page (2026-12-24)

Evidence for decisions 213 and 214, two previews on `feat/diagram-look`, a
branch on top of `feat/two-column` (203). Script:
[`2026-12-24-diagram-look.mjs`](./2026-12-24-diagram-look.mjs).

## Two devices, one diagram (213)

The script opens four documents of 80 generated sections, one diagram in each,
on "devices" whose font for Trebuchet MS is DejaVu Sans, Liberation Sans or
Carlito. It counts sections that two devices cut or lay out differently.

| Devices compared         | Before, cut differently | Before, other diagram size | After |
| ------------------------ | ----------------------- | -------------------------- | ----- |
| DejaVu / Liberation Sans | 9 of 324                | 240                        | 0     |
| DejaVu / Carlito         | 6 of 324                | 180                        | 0     |

Those are Chromium's counts. The review of 203 had generated its own
documents; on those, three engines gave 1 to 3 sections before and 0 after,
and Chromium, Firefox and WebKit cut every section alike in both builds.

## What it does to a diagram

Inter's lines are 5% taller than Arial's, and its words are wider. Against
Liberation Sans, which has Arial's widths, a diagram that stands at the 60%
limit gets 0 to 7% smaller, and labels move by 0 to 29 px on the slide (the
median of each diagram), 50 px at most. No page of the sample or of the five
documents breaks elsewhere. One more diagram, the user flow of
`feature-design.md`, falls under the readable size (0.66 to 0.59, because the note that then appears takes height too). On the 324
sections, 2 are cut elsewhere. The machine has no Trebuchet MS, so the change
on a Mac or on Windows is not measured.

Every label of 19 diagram types uses Inter, except the numbers of a sequence
diagram's `autonumber`, which Mermaid sets in `sans-serif` inside a circle of
fixed size. Labels stay inside their boxes in flowchart, state, class, ER and
sequence diagrams (`src/deck/diagramFont.browser.test.ts`). Two things ran over
before and still do: a sequence note `over` two participants wider than the
space between them (41 px a side against 32 px for a long Turkish note), and the names on a radar
chart, which leave the drawing by 8 px against 4.

## Filling the page (214)

Of the sample's 7 diagrams 2 grow, both from very small to small. Of the 14 in
the five documents 3 grow:

| Diagram                                | Before | After |
| -------------------------------------- | ------ | ----- |
| Containers (architecture-overview)     | 0.72   | 0.99  |
| Finding the cause (postmortem)         | 0.55   | 0.75  |
| System context (architecture-overview) | 1.00   | 1.24  |
| Proposed architecture (sample)         | 0.31   | 0.39  |
| Request flow (sample)                  | 0.24   | 0.30  |

"Finding the cause" loses its "too small to read" note. With a limit of 1
instead of 1.6, System context would stay as it is and the others would not
change. The two-column note estimated 4 of 7 in the sample from the free
height; laid out, 2 get a fifth larger.

2,500 random slides against the same slides with neither rule: nothing lost, no
page more, no diagram smaller, no new overflow, and text above a grown diagram
in the same place.

## Cost

Pagination alone, median of 20 interleaved runs in Chromium:

| Document                       | Neither | Columns (203) | Columns and growth |
| ------------------------------ | ------- | ------------- | ------------------ |
| Sample                         | 110 ms  | 113 ms        | 117 ms             |
| 80 sections, a diagram in each | 316 ms  | 462 ms        | 503 ms             |

Opening the sample, median of 14 opens each on a shared machine: 2528 ms
before, 2597 ms with 213, 2660 ms with both, with a spread of 1000 ms. The font
files are the ones a deck loads already.

## Found on the way

A Git graph or an architecture diagram shows an error in the document view
("Trying to create an existing branch"). The hidden deck and the document view
render at the same time, and Mermaid parses both into one shared state. `main`
does it on every open, 4 of 4. Not fixed here.
