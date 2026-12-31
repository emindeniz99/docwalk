# CONTEXT.md: docwalk glossary

The words this project uses in code, docs, commits and the UI. One entry per
term, alphabetical. Numbers refer to rows in `docs/decisions.md`.

## Terms

**Agenda slide**: a slide, after the cover, that lists the deck's sections at
its top slide level, each a link to its section; a long list is paginated by
item. Its pages are addressed `Agenda/<n>`, an id no heading can take. Off
by default; the switch is this browser's, in `localStorage` (183). Code:
`agendaEntries`, `buildAgenda`, `AGENDA_ID`.

**Agent**: a coding agent in a room through `docwalk-mcp`. It may read the
document and move the deck; it changes the document only while the
presenter has **agent edits** on (59, 67). Code: `RoomAgent`, `answerAgent`.

**Agent edits**: the "Allow agent edits" switch in the remote dialog. Off in
every new room and after a reload (67).

**Anchor**: what a comment points at: a heading's GitHub slug, or a Mermaid
node (nearest heading, diagram number under it, node id from the source).
A heading's anchor can carry a **quote** (208). Never a slide index or a
character offset (55, 65). Code: `Anchor`.

**Atomic block**: a rendered block pagination never splits: a code block, a
Mermaid diagram, an image, a display equation. One taller than an empty
slide gets a **diagnostic** (19, 101).

**Base level**: the heading level that starts slides. `auto` picks it with
Pandoc's rule, skipping the **document title** (14); the user can override
it (20). Code: `SectionPlan.levels`.

**Document title**: the only H1, when it comes before every other heading.
It becomes the cover slide. Code: `findTitleHeading`.

**Breadcrumb**: the trail of parent headings shown on a slide, such as
`Failure handling › Retries` (15, 17).

**Continuation slide**: a slide pagination created from an overflowing
section. Its title carries "· continued"; a table on it repeats its header
(18).

**Countdown**: the presenter window's clock to a target time in whole
minutes. It pauses, resets, and goes below zero when the presenter runs
over. It is the window's own clock in `sessionStorage`, apart from the
Elapsed clock that reads the bridge's `startedAt` (80). Code: `Countdown`,
`src/presenter/pacing.ts`.

**Dark slides**: the white slide shown inverted on screen, with pictures in
their own colours, while presenting or following. Off by default; the switch
is this browser's (273). A filter, not a second theme. Code: `useDarkSlides`,
`data-dim`.

**Diagnostic**: a visible warning that content does not fit or cannot be
rendered. docwalk shows one instead of clipping or shrinking (19).

**Diagram focus**: the mode a click on a Mermaid diagram opens: fit, zoom,
pan, reset, fullscreen, pen and laser (3, 28, 29), and a list of the
diagram's links (253).

**Diagram tour**: stepping through a diagram's nodes in the diagram focus
view. The steps form a path, the last one current; it belongs to the open
view and is mirrored to followers as node numbers (109). Code:
`src/deck/diagramTour.ts`, `tourModel.ts`.

**Document mode**: the doc rendered as GitHub would show it, scrolling, no
slides (3, 10).

**Emoji shortcode**: `:name:` in text, shown as gemoji's character, as
GitHub does (`:rocket:` is 🚀). Only text nodes outside code, keys,
formulas and diagrams change; an unknown name stays as written, and titles,
breadcrumbs and the outline keep the shortcode (101). Code:
`src/render/emoji.ts`, `emojiMap.ts`.

**Epoch**: the start of one presenter connection to a room, in
milliseconds, always later than the tab's earlier connections to that room.
It leads the presenter's sender id, which the presenter signs; a follower,
phone or agent drops a signed frame from an older epoch than one it took
(170). Code: `presenterSender`, `EpochGuard` in `src/remote/replay.ts`.

**Focus view**: the full-window view that a click or Enter opens on a
diagram, a code block, a table or a loaded image. Diagrams and images zoom
and pan on a canvas; code and tables scroll and zoom by type size. One
dialog, toolbar, Tab trap and focus return serve all four (87). Code:
`src/deck/focus.ts`, `focusTargets.ts`.

**Folder deck**: the Markdown files of one workspace folder shown as one
read-only deck, a README first, then in the file list's order. Its text is
**joined** from the files so that each reads as it does alone, and every
file opens with an H1 slide. An anchor in it is the **file's name**, a `~`
and the heading's anchor in its file (`0003-read-replica~context`), so a
file that comes or goes moves no other file's slides. It has no document identity: comments are off,
and marks and moved frames last until the reader leaves it (215). Code:
`joinFiles`, `fileAnchor`, `src/workspace/folderDeck.ts`, document source
`{ kind: "folder-deck" }`.

**Frame**: one section of the map's plan, drawn as a box on the map: a
heading at the document's slide level or one below it, or a part cut by a
thematic break. Its id is the heading's anchor. The map has one **current
frame**. The slide address stays the deck section that holds the frame's
first line; `?frame=<id>` in the link and `frame` in the room's state name
the frame inside it, only while the map shows (140, 145, 153). Code:
`MapFrame`, `MapView`, `src/map/route.ts`.

**Front matter**: the YAML block between two `---` lines that a file may open
with: the document's metadata, not Markdown and not a slide. The document
view and the map's first frame show it as a table, and its `title` names a
document whose first heading is no H1 (217). Code: `frontMatter`,
`frontMatterTable`.

**Full mode**: a deployment with the Worker, so `/api` exists: OAuth and
remote control (37, 38). Opposite: **static mode**.

**Layout**: where the reader put the map's frames by hand, while
**arranging** them (the "Arrange frames" toggle or the palette, then a drag
or the arrow keys). Only moved frames have a place; a moved frame leaves its
slot in the column empty, and a frame that would cover an earlier one sits
below it. It lives in this browser's IndexedDB (`docwalk-map`) under the
document key comments use, and never reaches the Markdown, the link, the
room or an export. It follows a workspace file through a rename or move (260).
Reset layout puts every frame back (158). Code:
`placeFrames`, `src/map/savedLayout.ts`, `layoutStore.ts`.

**Line mark**: the fill and bar on a code line that the viewer clicked in a
code focus view. It belongs to the open view: it is never written to the
Markdown or the address, and it is gone when the view closes (87). The
presenter's line marks are mirrored to followers while the view is open
(106). Code: `aria-pressed` on `.docwalk-code-line`.

**Line number**: the number of a line in a code focus view, counted from 1
and the same number its accessible name and the mirror use. The stylesheet
draws it in the **gutter**, which stays at the start edge while the code
scrolls sideways; a copy never holds it, and slides show none (204). Code:
`data-line` on `.docwalk-code-line`.

**Local folder**: a folder on disk the user opened through the File System
Access API. Its files are saved only on Save or Ctrl/Cmd+S, and reload when
they change on disk (58). Code: root `"folder"`.

**Math**: a formula in one of GitHub's four forms: inline `$…$` or
``$`…`$``, and the **display equation**, `$$…$$` on lines of their own or a
` ```math ` fence. docwalk draws it as MathML built from an allowlist after
both sanitizers; one it cannot draw keeps its TeX source. Temml runs in
the **math worker**, a dedicated Web Worker that gives each formula 500 ms.
A display equation is an **atomic block** that scrolls inside itself, and
one wider than the slide gets a **diagnostic** (101). Code:
`src/render/math.ts`, `mathRender.ts`, `math.worker.ts`, `mathTree.ts`,
`mathRebuild.ts`, `mathAllow.ts`.

**Mirror**: what the presenter shows others as it happens: the laser, pen,
highlighter, line, arrow and shape marks, the whiteboard, and the focus view
with its zoom, scroll and line marks.
Followers get it as signed `mirror` messages in slide units, and the
presenter window gets the laser and marks over the bridge. A focus view
names its block by kind and place on the slide (106). It goes outward only,
stays in memory and is never written to the Markdown (88). Code:
`src/annotate/mirrorFeed.ts`, `mirrorStore.ts`, `mirrorView.ts`,
`src/deck/focusMirror.ts`.

**Measurement pass**: the post-render check of a slide and each Mermaid host
for overflow, run in the order of decision 22.

**Orphaned comment**: a comment whose **anchor** is no longer in the
document, or whose **quote** is gone or could stand at two places (208).
It stays listed apart until the user deletes it; it is never dropped (55).

**Pacing bar**: two bars in the presenter window, the share of the target
used and the share of the slides done, with a verdict (ahead, on pace,
behind, over time). The slide on screen counts as half done, and the position
comes from the audience's address list (80). Code: `PacingBar`, `slideShare`.

**Part**: one encrypted piece of an agent message too large for a relay
frame, addressed to one participant (67). Code: `src/remote/parts.ts`.

**Present frame**: how the presented slide sits on the screen (77). **Fill**,
the default, gives it the whole screen up to its 16:9 fit and paints the
rest in the slide's colour; **card** is the white slide on the dark stage.
Code: `usePresentFrame`, `data-frame`.

**Presenting controls**: the bar above the slide while presenting (counter,
address, overview, Exit), the annotation tools and reveal.js's arrows. They
hide when nobody touches anything and the slide grows into their room (75).
Code: `usePresentChrome`, `data-chrome="hidden"`.

**Quote**: the selected words a comment is about, with the text right before
and after them, looked up in the text under the comment's heading (208).
Code: `Quote`, `findQuote`.

**Revision**: 16 bytes of the SHA-256 of the document text. An agent's write
that names an old revision is refused (67). Code: `revisionOf`.

**Saved marks**: the pen, highlighter, line, arrow and shape marks on a
document's slides, kept in this browser's IndexedDB under the document
identity comments use and the slide address. A slide shows them again only while its text is the text
they were drawn on. Exports draw them unless the Export menu's Include
marks is off; Delete saved marks, in More actions or the palette, removes
them. They never reach the Markdown (105). They follow a workspace file
through a rename or move in docwalk and go when it is deleted (277). Code:
`src/annotate/savedMarks.ts`, `marksStore.ts`.

**Section**: the part of the AST between two slide starts at the base level.
One section yields one or more **slides**. Its id comes from the heading
slug and is stable across viewports (21); a heading with an empty slug
gets a **fallback address**, `heading-<hex code points>` (62). Code:
`headingIds`.

**Loop**: with it on, going forward from the last slide shows the first;
going back from the first stays there. Viewer state in the link as
`?loop=on` (241). Never "cycle" or "repeat". Code: `loop` in `Deck` and
`ViewerUrlState`.

**Advance on a timer**: while presenting, each slide stays a chosen number
of seconds and the next one follows, until the last slide (or round, with
the loop on). Viewer state in the link as `?advance=<seconds>` (251). The
control that holds it is **Pause**, and **Resume** lets it go on. Never
"auto-play". Code: `advance` in `ViewerUrlState`, `useAutoAdvance`.

**Section progress mark**: "Section 3 of 8" in the presenting bar, numbered
as on the agenda: it counts the chosen sections, never pages, and hides with
the bar. On by default; the switch is this browser's (183). On a landscape
bar under 1120 px the **short mark** "3/8" shows under the counter, and the
words stay for screen readers (188, 194). Code: `sectionProgress`,
`.docwalk-section-mark`, `.docwalk-section-mark-short`.

**Section selection**: the sections the viewer picks to present, kept in
the link as `?sections=<id>,<id>`. With none, or with every section
picked, the deck shows the whole document. The deck and what reads it
(outline, palette, overview, presenter list, exports) hold the picked
sections only; document mode and the editor keep the whole file (100). A
share link can carry the choice (271).
Code: `applySelection`, `SectionPicker`.

**Sketch**: a Mermaid diagram converted into an editable Excalidraw drawing
(canvas mode), opened from the diagram focus view. It lives in the browser,
keyed by document and diagram source, and never changes the Markdown (54, 64).

**Sidecar**: `<name>.comments.json`, the file a document's comments export
to and import from (55). The share link carries the same JSON.

**Slide**: one screen in presentation mode, addressed as `<section-id>/<n>`
(21).

**Slide fade**: a blank of the slide's colour that clears from each new
slide in 200 ms while presenting or following; the slide itself changes at
once. Off by default; the switch is this browser's (274). Code:
`useSlideFade`.

**Slide overview**: the grid of every slide's thumbnail, opened with O or
the grid button; Enter jumps to a slide. It replaces reveal.js's own
overview. Code: `SlideOverview`.

**Slide tone**: the soft tone on each slide change while presenting, and on
each change of frame while the map is presented (257), higher the further the
slide or frame is along. Off by default; the switch is this browser's (209).
Code: `useSlideTone`, `useFrameTone`, `toneHz`.

**Speaker note**: an HTML comment in a section, shown in the presenter
window under the current slide of that section. Tool directives such as
`prettier-ignore` are not notes. It is plain text, and it stays out of the
audience deck and document mode (79). Two export jobs carry it: Print with
speaker notes (114) and Download PowerPoint with speaker notes (207). Code:
`speakerNotes`.

**Static mode**: a deployment without the Worker. Everything except OAuth
and remote control works (37, 38).

**Task mark**: the empty, read-only box that stands where GitHub draws a
task item's checkbox. The state comes from the Markdown tree, the mark is
added after both sanitizers, and it is a drawing with a name, never a form
control (86). Code: `rehypeMarkTasks`, `rehypeDrawTasks`.

**Text hit**: a slide the command palette lists because its text holds the
query, not its title. It shows a snippet with the match marked and opens
the paginated page that holds the words. Diagrams and speaker notes are not
searched (81). Code: `SlideInfo.text`, `searchText`.

**Title slide**: a slide for a heading above the base level that has its own
content (15). A comment alone is not content (275).

**Wake lock**: the browser's Screen Wake Lock, held while presenting and
while the presenter window is open, so the screen does not dim. It fails
without a message when the API is missing or refuses (80). Code:
`holdScreenAwake`, `useWakeLock`.

**Whiteboard**: a blank page over the slide box, one per section, addressed
`<section-id>/board`. It has its own marks, which are mirrored and saved
like a slide's, and a change of slide closes it. Followers hear it open
and close as the `board-open` and `board-close` ops, and an export adds it
as a page after the section's last slide when Include marks is on (110).
Code: `src/annotate/board.ts`, `layer.setBoard`, `src/export/boardPages.ts`.

**Workspace**: the files and folders docwalk keeps for the user, either in
the browser's origin private file system (autosaved) or in a **local
folder**. The file panel above the outline shows it (57, 66). Several tabs
share the browser workspace through a `BroadcastChannel` and a Web Lock; an
edit one of them cannot write (the file is gone, or other text is on disk) is
**held back** until the user answers (90). The browser may clear it unless
**persistent** (91). Code: `src/workspace/`, document source
`{ kind: "workspace" }`.

**Draft**: a text that exists only in this browser, saved while you type: a
pasted text, an edited file or an edited link. Each has a record of its own
in `localStorage` (237). The Drafts section of the sidebar lists the ones
other than the open one. An opened file that nobody edited has a draft too,
until its page opens another document; its text is on the disk. An agent that
rewrites its own text goes on in one draft (276).

## Turkish UI terms

The Turkish catalogue (`messages/tr.json`, decision 56) uses one word per
concept, and `src/i18n/glossary.test.ts` checks the rows a test can check.
Add a row here before introducing a new one.

| English                     | Turkish                     | Note                                       |
| --------------------------- | --------------------------- | ------------------------------------------ |
| slide                       | slayt                       | "slayt düzeyi" for the base level          |
| deck                        | slayt destesi               | screen-reader role only; elsewhere "sunum" |
| present (button)            | Sunum yap                   |                                            |
| present the map             | haritayla sunum yap         | "sunum yap" as for Present; Exit is "Çık"  |
| presenter view              | sunucu görünümü             |                                            |
| presenting controls         | sunum düğmeleri             | not "kontrol", which also means check      |
| fill the screen, card       | ekranı doldur, kart         | the two present frames                     |
| presenter (the person)      | sunumu yapan kişi           | not "sunucu", which also means server      |
| speaker notes               | konuşmacı notları           | the comments panel in the presenter view   |
| overflow note               | taşma uyarısı               | the status bar's count; never plain "not"  |
| target time, countdown      | hedef süre, geri sayım      | "kalan süre" for the time left             |
| pacing bar                  | tempo çubuğu                | the group's name in the UI is "Tempo"      |
| over time                   | süre aşıldı                 | also the verdict when the clock is past 0  |
| audience window             | ana sunum penceresi         | the presenter's own main tab               |
| follower, follow along      | izleyici, sunumu izle       | "izleyici" names people, never a window    |
| phone remote                | telefon kumandası           |                                            |
| remote control              | uzaktan kumanda             |                                            |
| outline                     | ana hat                     |                                            |
| section                     | bölüm                       |                                            |
| section selection           | bölüm seçimi                | "Bölümler: tümü" when there is none        |
| section progress            | bölüm ilerlemesi            | the mark reads "Bölüm 3 / 8"               |
| slide overview              | slaytlara genel bakış       |                                            |
| slide tone                  | slayt sesi                  | the switch says "ses çal"                  |
| agenda (slide)              | gündem (slaydı)             | "slaydı", as "slayt" softens               |
| map (the view)              | harita                      | not "kanvas" (sketch), "genel bakış"       |
| front matter                | belge bilgileri             | the table's name for screen readers        |
| frame (on the map)          | çerçeve                     | one section of the map; not "slayt"        |
| arrange frames              | çerçeveleri yerleştir       | not "düzenle", which means edit            |
| layout (of the map)         | yerleşim                    | "sıfırla" resets it                        |
| task mark                   | görev işareti               | named "tamamlandı", "tamamlanmadı"         |
| text hit                    | metin eşleşmesi             | the palette's "Slayt metninde" section     |
| diagram, node               | diyagram, düğüm             |                                            |
| math, formula, equation     | matematik, formül, denklem  | "denklem" in "N denklem fazla geniş"       |
| emoji shortcode             | emoji kısa kodu             | the `:name:` text, not the character       |
| diagram tour, step          | diyagram turu, adım         | "Tur" on the button                        |
| focus view                  | odak görünümü               | "tam ekran" in the dialog's names          |
| line mark                   | satır işareti               | the "Temizle" button removes them          |
| line number                 | satır numarası              | in the code focus view                     |
| mark, saved marks           | işaret, kayıtlı işaretler   | what the tools draw; "Sil" deletes them    |
| mirror, mirrored            | yansıtma, yansıtılan        | the presenter's laser and marks on others  |
| sketch                      | çizim                       |                                            |
| laser                       | lazer                       |                                            |
| loop                        | döngü                       | "sunum döngüsü" for the switch (241)       |
| advance on a timer          | otomatik ilerleme           | "sn'de bir" for the chosen time (251)      |
| whiteboard                  | beyaz tahta                 |                                            |
| rectangle, ellipse          | dikdörtgen, elips           | drawing tools                              |
| highlighter, line           | vurgulayıcı, çizgi          | drawing tools; "çizim" is a sketch         |
| stylus                      | dokunmatik kalem            | the pen tool stays "Kalem"                 |
| comment, resolved, orphaned | yorum, çözüldü, sahipsiz    |                                            |
| quote (selected words)      | sözcükler                   | "seçili metin" for the selection itself    |
| workspace, local folder     | çalışma alanı, yerel klasör |                                            |
| files as one deck           | dosyalar tek sunumda        | "tek sunum olarak aç" for the action       |
| draft                       | taslak                      |                                            |
| editor                      | düzenleyici                 | CodeMirror and Monaco keep their names     |
| token                       | erişim anahtarı             | "anahtar" once the context is clear        |
| agent, room                 | ajan, oda                   |                                            |
| export, import              | dışa aktar, içe aktar       |                                            |
| footer, title in footer     | altbilgi, altbilgide başlık | the Export menu's checkbox (181)           |
| load                        | yükle                       |                                            |
| upload, nothing uploaded    | sunucuya gönder             | never "yükle", which means load            |

Style: address the reader as "siz" ("açın", "deneyin"). Never attach a
suffix to an interpolated value, because its vowel harmony is unknown:
put the value after a colon ("Kaydedilemedi: {path}") or before a word
that carries the suffix ("{path} klasörü", "{name} için"). Turkish nouns
stay singular after a number, so plurals need only an `other` branch.
