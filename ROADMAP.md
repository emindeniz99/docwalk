# Roadmap: docwalk

Dated 2026-11-11. Update this file when an item ships or a deferred item's
trigger fires, and delete the entry in the same commit.

## v1

Done on 2026-11-05: the week-1 spike, semantic pagination, the app shell,
editor, annotation, presenter window, inputs, Worker with GitHub App OAuth,
sharing, exports, remote control, `DESIGN.md` and the Stage look. Round 1
(merged the same day) added:

- Done 2026-11-05: slide overview (O, grid button, palette) replacing
  reveal.js's; short sub-heading parts share a page after a split; undo
  history per slide; overflow notes in presenter previews; the presenter
  window no longer loads reveal.js.
- Done 2026-11-05: GitHub alerts, footnotes on the slide that cites them,
  raw HTML behind the GitHub schema, sub-heading and empty-slug anchors, a
  55-vector sanitizer corpus with sanitize-twice properties.
- Done 2026-11-05: installable offline PWA (decision 63) with an update
  prompt; the precache follows the import graph (about 3 MB).
- Done 2026-11-05: CI runs e2e on Chromium, Firefox and WebKit plus a
  `/docwalk/` sub-path build, Lighthouse CI budgets, zizmor, nightly
  Stryker; manual Cloudflare and GitHub Pages deploy workflows.
- Done 2026-11-06: Paraglide i18n with an English and a Turkish UI and a
  language switch (decisions 30, 56).
- Done 2026-11-06: design polish: a source and preview switch on phones,
  aligned presenter slides, an empty-deck hint, failed diagrams in the
  yellow note, the update prompt kept clear of the status bar and the next
  arrow, and a lone `# Title` document titled by its heading.
- Done 2026-11-06: graduated from the playground monorepo to this public
  repository, with the static build on GitHub Pages.
- Done 2026-11-06: presenting controls hide when idle (75); fenced code
  coloured by language with Shiki (76); a fill-the-screen present frame,
  with the card as an option (77); presenter previews built one slide at
  a time so the audience tab no longer stalls in WebKit; a notice instead
  of a blank page below the browser floor (78); document-mode links scroll
  to their heading; the update toast and dialogs pad for the safe area.
- Done 2026-11-08: the v1 gaps in the decision list (rows 82 to 85):
  remote control recorded as part of v1 (refines 8); the app's slide
  overview recorded as replacing reveal.js's (refines 3, 17, 27); the
  Lighthouse floors recorded (refines 43); `e2e/aria-snapshots.spec.ts`
  pins the accessible tree of the edit, document, present and presenter
  views, the overview, the palette and two dialogs on three engines. No
  screenshot assertion: PNG baselines are per engine and operating system,
  and nothing here can make Ubuntu ones (85).
- Done 2026-11-08: focus view for code blocks, tables and loaded images
  (decision 87): the diagram's view reused, click or Enter opens it, code
  lines can be marked and cleared, and an open view closes on a rebuild or a
  slide change. `e2e/focus-view.spec.ts` and
  `src/deck/focusTargets.browser.test.ts` cover it on Chromium.
- Done 2026-11-08: the presenter's laser (its own and a phone's), pen and
  arrow strokes, erase, undo, redo, clear, slide changes and the diagram
  focus view mirrored to followers, signed like the state; the laser and
  marks also reach the presenter window over the bridge (decision 88).
  `src/annotate/mirrorFeed.test.ts`, `mirrorStore.test.ts`,
  `mirrorView.browser.test.ts`, `src/remote/remote.browser.test.ts` and
  `e2e/mirror.spec.ts` cover it on Chromium; Firefox and WebKit run in the
  fork's CI.
- Done 2026-11-09: saved marks (decision 105): the presenter's pen and
  arrow marks stay in this browser per document and slide, come back on
  reload, and the PDF, HTML and PNG exports draw them unless Include marks is
  off; More actions or the palette deletes them. Stored records are checked
  for size before parsing. `e2e/saved-marks.spec.ts` covers it (3 tests on
  Chromium).
- Done 2026-11-09: Markdown fidelity (decision 107): each page of a split
  slide shows the footnotes its own text cites; headings inside quotes,
  alerts and list items get their GitHub anchor; a preamble of comments
  above the first heading opens no slide and its notes go to the first.
- Done 2026-11-09: the code, table and image focus views mirrored to
  followers with their zoom, scroll and code line marks, inside the signed,
  sealed mirror messages (decision 106). Code blocks, images and diagrams are
  numbered across their section, so a follower with other page breaks opens
  the same block or nothing. `e2e/mirror-focus.spec.ts` covers it (6 tests
  on Chromium).
- Done 2026-11-09: choosing the sections to present (decision 100): a
  dialog from the sidebar, the palette or More actions, kept in the link as
  `?sections=`; the deck, outline, palette, overview, presenter list and
  exports hold the chosen sections, and document mode and the editor keep
  the whole file. `e2e/sections.spec.ts` covers it (19 tests on Chromium).
- Done 2026-11-09: the diagram tour (decision 109): in the diagram
  focus view, T or the Tour button steps through a flowchart, class, state
  or ER diagram node by node along its edges, fading what is not linked and
  naming what is; followers see the same path. `e2e/diagram-tour.spec.ts`
  and `e2e/diagram-tour-mirror.spec.ts` cover it (5 tests on Chromium).
- Done 2026-11-09: math and emoji shortcodes (decision 101): `$…$`,
  ``$`…`$``, `$$…$$`, ` ```math ` fences and `:rocket:` render as on GitHub.
  Temml builds each formula in a Web Worker, stopped after 500 ms; the page
  rebuilds its tree from data through an allowlist and holds lengths to
  4 em. `e2e/math.spec.ts` covers it (6 tests on Chromium).
- Done 2026-11-09: a whiteboard per section, rectangle and ellipse tools,
  and stylus input (decision 110): W, the toolbar or the palette
  opens a blank page with its own marks, mirrored to followers and the
  presenter window, saved with the document's marks and printed after its
  section; R and C draw shapes; a pen draws without choosing a tool, and
  once a pen has touched the screen fingers change slides.
  `e2e/whiteboard.spec.ts`, `e2e/stylus.spec.ts` and `e2e/shapes.spec.ts`
  cover it (15 tests on Chromium).
- Done 2026-11-09: speaker notes in print (decision 114): Export ›
  Print with speaker notes puts each chosen section's notes on a page after
  its last slide; the HTML file and PNG images never carry notes.
  `e2e/export.spec.ts` covers it.
- Done 2026-11-09: the security review of PR #5 (decisions 116 to 121):
  palette text search folds each slide once and runs `indexOf` per
  keystroke; the countdown is signed and the remote link carries the
  public state key; only a signed state makes a client say hello again; a
  link or file asks before it deletes comments here; a `?src=` document's
  comments and marks key by origin and path, moved once from the old key;
  a case-only rename picks a free temporary name; the notes panel says
  notes are not private. Rows 97, 98 and 109 to 115 were accepted by the
  owner with the merge of PR #5.
- Done 2026-11-09: a `?src=` document's sketches key by origin and path
  like its comments and marks, and move once from the old key on the next
  opening of the sketch dialog (decision 122).
- Done 2026-11-09: the palette filters slide titles by folding each title
  once per deck and running `indexOf`, as its text search does: a
  keystroke over a 2 MB heading makes 13 collator calls instead of 6.3
  million (decision 123).

Still open in v1:

- Decision 43's 1.5 s open budget does not hold. On 2026-11-08 a Windows
  desktop (Ryzen 7 7800X3D, Chromium 156, `--workers=1`) gave a median of
  1774 ms over 7 runs of `e2e/perf.spec.ts` (809-line fixture, 14 diagrams)
  and the CI runner 2559 ms. A perf pass on 2026-11-09 moved Shiki into a
  Web Worker (row 76) and made pagination keep the blocks two tries share.
  On a shared 4-core Linux machine (Chromium 1243, load average 2 to 3), 14
  interleaved runs each gave a median of 2443 ms against 2645 ms before.
  Mermaid's renders take about 1150 ms of that (two parses per diagram and
  DOMPurify, rules 4 and 5), start-up before the document arrives about
  480 ms, pagination 180 ms and the overflow pass 80 ms. At the same ratio the
  Windows desktop would read about 1640 ms, still over, and CI more. Reaching
  1.5 s on CI needs less Mermaid work before measuring, which rule 4 does not
  allow, or a faster Mermaid. Repaginate read 317 to 379 ms on that machine
  against 300 ms (214 ms median on the desktop). The first load is 993 kB gzip
  (decision 124: warn above 3 MB, fail above 5 MB). The spec warns above the budget and fails above three times it;
  the threshold is unchanged.

## v2: workspace and agents

Done 2026-11-05 (decisions 57 to 59, details 66 and 67): browser workspace in
OPFS with templates and zip import/export; local folders with save on
request, reload on change and conflict prompts; `docwalk-mcp` with "Allow
agent edits", whose writes land as edits of the open file (autosaved in the
browser workspace, unsaved until Save in a local folder). Also done that
day: Monaco as an optional editor (53), canvas mode (54, 64) and comments
(55, 65).

Done 2026-11-09 (decisions 89 to 93): the browser workspace follows edits
from another tab and asks before it writes over a file another tab changed or
deleted; without `FileSystemObserver` a local folder's tree is listed every
3 s; the browser is asked to keep the workspace after the first save; comments
and sketches follow a rename or delete past the 5000-entry cap; Save refuses
to write over a local file it cannot read, and the zip export refuses to leave
out files past the cap. `e2e/workspace.spec.ts` passes on Chromium and Firefox
here. Playwright's WebKit on Windows leaves OPFS writes empty, so 9 of its 15
tests fail on that engine on the base branch too; WebKit rests on the fork's
CI.

Done 2026-11-09 (decisions 94 to 97): comment count markers sit beside
commented headings on the scaled slide, at least 24 px at any scale;
deleted comments leave tombstones, so an older link, sidecar or tab does
not bring them back; node comments follow their diagram when diagrams
trade places; a new comment can carry a display name kept in this
browser. `e2e/comments.spec.ts` passes 11 of 11 on Chromium.

Done 2026-11-09 (decision 102): a switch of editor keeps the cursor line;
the palette offers the other editor; a pick in one tab applies in the
others; Monaco's own Markdown grammar colours a list item's indented
paragraphs as text; Monaco's panels are Turkish for Turkish viewers.
`e2e/editor-choice.spec.ts` passes 10 of 10 on Chromium.

Done 2026-11-09 (decisions 98 and 99): canvas mode names Excalidraw's menu
and zoom buttons, so axe runs on it without exclusions; the Library hides
its Browse libraries link; a Saved sketches panel deletes stored sketches;
full storage and a missing `crypto.subtle` are reported as such. The
installed app opens Markdown files from the file manager (Chromium), checks
for a new version once an hour while visible and online, and F6 reaches the
update prompt; `pnpm size` starts size-limit through Node, so it runs on
Windows. `e2e/canvas.spec.ts` (7) and `e2e/pwa.spec.ts` (12) pass on
Chromium here.

Done 2026-11-11 (decisions 125 and 126): the simplification pass, with nothing
a user sees changed and no test assertion touched. `src/App.tsx` went from
1,466 to 891 lines; its jobs moved into one hook each in their area's folder.
The follower mirror draws pen and arrow marks with `markSvg.ts` (`mirrorView.ts`
251 to 188 lines). Three unused definitions went, and 131 symbols only their
own file uses lost `export`. The health check no longer loads the sign-in
chunk. App shell 430.7 to 432.1 kB gzip; first load 994 kB, 84 files, before
and after.

## Follow-ups

Needs the owner:

- Repository settings now that it is public: private vulnerability
  reporting, secret scanning and push protection (Settings, Security; then
  drop the paragraph in `SECURITY.md` that says they are switched on at
  that point); Actions' default token set to read-only; a ruleset on
  `main` that allows merge commits only; topics on the repository page.
- Cut the first tag, `v0.1.0`, once `main` is green.
- Cloudflare deploy, for sign-in and remote control: needs
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as secrets of the
  `docwalk-cloudflare` environment, deployment branches limited to `main`.
  The workflow has not run yet.
- First npm publish of `docwalk-mcp`: trusted publishing cannot create a
  package, so the owner publishes the first version by hand.
- CI, Lighthouse, zizmor, the Pages deploy and the nightly Stryker run
  have all run on GitHub. zizmor runs with `--offline` and no token, so its
  online audits stay off. All seven pinned actions' tags matched their SHAs
  on 2026-11-09. The 7-day age rule covers actions too (owner, 2026-11-13;
  CONTRIBUTING, "GitHub Actions").
- A real `showDirectoryPicker` folder on a real disk in desktop Chrome:
  handle kept in IndexedDB, permission asked again on return. Every test
  uses an OPFS handle in its place.
- `vite-plugin-pwa` stays out while `trustPolicy: no-downgrade` rejects
  workbox-build; the in-house plugin is the workaround, not a policy change.

Later rounds:

- CI speed, on the same runners (no extra jobs or sharding: the owner wants
  no added runner cost). Done on 2026-11-14: tests that measure time carry
  the `@timing` tag and run alone on one worker after the rest (the frame-gap
  test had failed at 632 ms of its 500 under a third worker), and the e2e
  workers are set per engine in `ci.yml`. Measured over three runs each, the
  main step took Chromium about 15 min with two workers and 11 with three,
  Firefox 16 and 13, WebKit about 24 and 25 (20 to 30 from run to run), so
  WebKit keeps two. On 2026-11-14 the 10 slowest WebKit tests took 29 to
  35 s each in a full run, and the median test 13 s. One cost runs through
  most of them: the 800-line sample takes 6 to 9 s to render on WebKit, and
  many tests then replace it with a short document of their own. Five of the
  ten now open their own document by `#doc=` link (`docLink` in
  `e2e/helpers.ts`), and the wake-lock test presents twice on one load
  instead of loading the sample again. Medians of three runs each, each test
  alone on WebKit: saved marks 23.9 to 9.0 s, cursor follow 10.1 to 3.2,
  phone countdown 26.6 to 19.7, whiteboard 15.5 to 11.5, wake lock 12.1 to
  8.9, agent long doc 23.3 to 21.7 (its Mermaid chunks now load during the
  long write instead). Left as they were: the presenter-window audit (axe
  checks the sample's previews), the display-name comment test (its reload
  needs the paste kept as the draft) and two workspace tests (a link in the
  address bar would send them through the workspace's replace guard). On
  2026-11-16 a second round moved 100 more tests in 24 spec files to
  `docLink` (97 run on WebKit, three are Chromium's pen tests). Alone on
  WebKit with one worker those 97 took 400 s instead of 728 (medians of three
  interleaved runs); markdown, focus-view, pacing, speaker-notes,
  aria-snapshots, comments and tasklist saved 23 to 42 s each. The whole
  WebKit suite with two workers took 20.3 min instead of 23.0 (one run each
  on a shared machine, busier during the second). Still on the sample or the
  paste, each for a reason: tests about an edit, the draft or a reload of
  the paste (`app`'s source edit, both `share` tests, `sections` editing,
  `i18n`'s draft, three comment tests that reload "/", the comment diagram
  swap, the Monaco switch of typed text, the agent write gate,
  `workspace`); `math`'s chunk test, whose negative case is the sample's
  timestamps and code; two tests that wait for a slide address in the URL,
  which a `#doc=` page never writes (`deck`'s presenter overflow note, the
  palette's hostile text); `subpath`, which runs on Chromium alone under
  `/docwalk/`; and `highlight`'s three older tests, whose first one failed on
  WebKit by link until decision 173 fixed the code colours and added a link
  test of its own.
- Remote links made before decision 117 carry no `p=` (the presenter's
  public state key), so a phone or agent that joined with one shows no
  countdown and never says hello again (118) until the presenter shares a new
  link. Nothing in code can repair an old link; the presenter window could
  say so when such a remote joins.
- Workspace: no fallback for Safari before 26 (no `createWritable`) or
  private windows; the panel stays hidden there (decision 89). A rename or
  move made on disk, outside docwalk, does not carry comments and sketches:
  a file's identity is its folder and path (65), and a guess from size, time
  or text would hand one file's annotations to another (decision 92). A
  rename in another tab reads as a deletion in this one (decision 90).
  Without `FileSystemObserver` a change can show up to about 3 s late.
- Agents: the e2e relay copies `worker/room.ts` instead of running the
  Worker under Miniflare; `e2e/mcp.spec.ts`, a real-socket session with the
  built bin, passed 3 of 3 on Node 22.23.4 on 2026-11-09 (the MCP unit tests
  20 of 20), but CI runs Node 24 only, so nothing holds `engines` (>=22) in
  place; a device that left is still counted (there is no goodbye), and an agent built before decision 111 stays uncounted after a presenter reload;
  a remote link made before decision 117 has no state key, so its phone
  shows no countdown and never says hello again (decision 118);
  `docwalk-mcp` is not on npm yet.
- Markdown (decision 107): raw HTML headings (`<h2>…</h2>`) and headings
  inside footnote definitions get no anchor; a heading's slug comes from its
  source text, so `## Foo <sup>beta</sup>` gives `foo-supbetasup` where
  GitHub would give `foo-beta`; GitHub's numbering of duplicate slugs across
  nested headings is read from its behaviour, not from a captured fixture.
- Saved marks (decision 105): marks do not follow a workspace rename or
  delete; two tabs on one document each keep what they loaded and the last
  save of a slide wins; marks travel in no share link, sidecar or zip; undo
  cannot remove a restored mark (the eraser and Clear can); on plain http,
  where the browser cannot hash, marks are neither saved nor exported, and
  comments stay "loading"; `markSvg.ts` repeats `mirrorView.ts`'s drawing.
- Comments (decisions 94 to 97): a tombstone list stops at 500, so a very
  old file can bring back a deletion older than the 500 newest; a node
  comment's `sig` describes the diagram when the comment was written, so
  after an edit a later swap is judged by position; the display name is
  not an identity (anyone can type any name); a long share link drops its
  tombstones before its comments; a link's or file's tombstones for
  comments here wait for the user's Delete and are lost if the notice is
  dismissed (decision 119); two `?src=` documents that differ only in
  their query share comments, marks and sketches (decisions 120 and 122).
- Canvas: the Library's Publish form remains (Excalidraw has no switch for
  it); sketches stored under a `?src=` document's old key stay until that
  document's sketch dialog opens again (decision 122); stored sketches are deleted by hand from the Saved sketches panel,
  never pruned automatically; cylinders convert to rectangles; the Turkish
  strings have not been read by a native speaker.
- Monaco: its own text keeps the language it loaded with until a reload;
  the chunk is 833 kB gzip and stays whole, because the hover that shows
  notes pulls in most of what could be split (decision 102); list content
  offsets past 16 columns count as 16, and a tab ends a list item.
- PWA: the file launch is tested with a stand-in `launchQueue`; no real
  file-manager launch has been tried.
- CI and quality: mutation survivors are reported, not fixed, except in
  `src/share/fragment.ts`, whose tests now hold real documents that only its
  schema refuses (65 to 68 killed on 2026-11-09; the 8 left are equivalent
  mutants, such as padding that `atob` does not need); on 2026-11-14 tests
  killed survivors in three more modules (one file at a time, scores before
  and after): `src/sectioning/sectionize.ts` 94.83 to 98.52, `src/url/state.ts`
  86.38 to 92.02, `src/shell/slideSearch.ts` 76.45 to 90.35 (93.44 in the run
  before the last test; its caches are module-wide, so a mutant's verdict can
  depend on which mutants ran before it, and two runs of the same tests can
  differ by a few points). The mutants left are equivalent: caches and their
  limits, guards that the id regex, the parser round trip or `indexOf` repeat
  one step later, `position?.` (the parser always sets a position), and the
  fold's `\s+` and Turkish lower-casing branch. Not fixed, and a different
  decision from the old title filter: "oﬃce" now matches "ffi", which React
  Aria's window did not. Lighthouse SEO has a
  0.95 floor since 2026-11-09 (decision 104). "Editing the source … notes in the gutter"
  (`e2e/app.spec.ts`) failed once on WebKit; on 2026-11-09 the stale-deck
  note on line 1 was fixed (cosmetic, not the cause) and the test waits for
  the ready deck, but it still fails if a rebuild takes over 5 s, which was
  not measured on WebKit. The presenter axe test's 90 s
  budget assumes CI is about twice as slow as a local run; it was not
  measured on CI.
- Speaker notes (decision 79): since 202 (2026-12-10) a part after the first
  slide that holds only HTML comments opens no slide, and its notes go to the
  next slide, or to the last one; later parts keep their numbers. A part of
  `&nbsp;` alone keeps its slide, except above the first heading (107). Saved
  marks and a board drawn on such a blank slide stay
  under its old address. Left for the owner: a comment right under a heading
  above the slide level, with no break between, makes a title slide of that
  heading, and under `auto` Pandoc's rule counts a comment as content. Only Print with
  speaker notes carries them out of the app (decision 114); they show
  Markdown as plain text and are not private: the document text carries
  them in every share link and room (decision 121). A print started during a rebuild can miss
  a renamed section's notes.
- Countdown, pacing bar and wake lock (decision 80): the target cannot change
  while it runs (Reset, then a new value, restarts the clock), and the
  countdown ends when the presenter window closes. The real wake lock is
  tested in Chromium only; Firefox and WebKit run the tests for a missing or
  refusing API. The phone remote shows the presenter window's countdown,
  read-only (decision 112), and only when the presenter signed it
  (decision 117); a follow link shows nothing, by
  design. The phone cannot start, pause or reset it, shows no pacing bar,
  and with two presenter windows shows whichever spoke last. Chrome's
  throttling of a window hidden for over five minutes may starve the
  window's 2 s heartbeat and blank the phone's clock; nobody has checked
  this by hand yet.
- Full-text slide search (decision 81): diagram labels are not searched, a
  query is one contiguous phrase (no fuzzy or any-order matching), and in the
  Turkish UI `gec` does not find `geç`, because the collation that the title
  filter always used treats ç, ğ, ö, ş and ü as letters of their own. Ten
  text hits show at most.
- Focus view (decision 87): checked on Chromium only; Firefox and WebKit run
  in the fork's CI. The diagram view still stays open over a rebuild and a
  slide change while the other three close (its own test says so); line
  marks are not kept between openings; a listing of 30,000 lines takes about
  3 s to open and one of 150,000 about 17 s, and scrolls slowly (204); a table
  fitted at the 0.75 floor still scrolls sideways; a double-click that
  selects a word in code or a table opens the view on its first click; the
  view is not in any export, and the presenter window shows no focus view
  (decisions 88 and 106). Clear in the code view disables itself while
  focused, so focus falls to the page and Escape no longer closes the view. A
  blocked image in the table view keeps its load button, a tab stop that
  loads nothing there (read from `cleanCopy` in `src/deck/focus.ts`, not
  tested); the code view drops that button since 2026-11-13.
- Mirrored focus views (decision 106): a table split differently on two
  screens can open a different part of it on the follower; a follower that
  has not loaded the image opens nothing.
- Mirroring (decision 88), known gaps: a follower that paginates a section
  differently shows marks only on a page with the presenter's address; a
  slide with over 200 strokes is mirrored with the newest 200; a relay that
  drops a `focus-close` leaves a follower's view open until it presses
  Escape or the next resync; a follower's own close of the mirrored view
  holds until the presenter opens another diagram; a phone remote that
  moves the slide while a diagram view is open leaves that view open on
  both screens; a follower that joins inside the resync gap waits for the
  next resync: 2 s, longer after a costly one (about 7.6 s for a slide at
  the receiver's limits). Decision 103 (2026-11-09) fixed the review's
  findings: a resync opens with `keep` instead of clearing, a stroke in
  progress resyncs only as far as it was sent, and hellos are coalesced.
- Choosing sections (decision 100): the share link and the follow link
  leave out `?sections=` (the owner decides whether the share link should
  carry it); a follower counts every slide; the presenter window still
  builds previews for skipped sections.
- Links during a rebuild: a link followed while a rebuild is in flight (the
  250 ms after an edit) is overridden by the editor's cursor-follow in the same
  pass. Letting the hash win needs a decision row (`useUrlSync` and
  `followCursor` in `App.tsx`); the owner decides.
- Shortcut hints: on Apple platforms `ModShortcut` draws the command glyph
  as an `aria-hidden` icon, so the palette button's accessible name ends in
  "K" with no modifier (the ARIA snapshot on WebKit shows it). A screen
  reader user on a Mac hears the key without knowing it needs Command.
  Judgement call, not changed here.
- Accessibility judgement to confirm: in the fill frame (decision 77) the
  deck's focus ring hides with the idle controls, read as meeting WCAG
  2.4.7 because it shows whenever they do. A stricter reading keeps it
  visible at all times. In Firefox the deck's focus stays invisible after
  Present's click until Tab moves it.
- Layout (decision 108): with the comments panel open and a window
  narrower than about 1264 px the annotation tool groups wrap again, with
  every control reachable; the diagram focus view copies the SVG with its
  ids, so they repeat while it is open; at 1280 px the app header takes two
  rows (113 px against 63 px at 1440).
- Code colours (decisions 76 and 115): a grammar that lands after the 5 s
  timeout colours its blocks in place within 60 s, but an open overview or
  focus view keeps its plain copy until reopened, and the presenter's previews
  stay plain until their next build; Shiki's precompiled grammars with its raw
  engine (experimental upstream) would save an estimated 18 kB of the first
  load; a language outside the 24 stays plain.
- While presenting in real fullscreen, Escape with a dialog open closes the
  dialog and leaves fullscreen (browsers keep the key); presenting goes on
  windowed until a second Escape. The owner keeps this (2026-11-13): Chromium's
  Keyboard Lock would fix it but makes users hold Escape to leave fullscreen,
  and Firefox and Safari lack it.
- Presenting controls (decision 75): check on a real iPhone, in Safari and
  from the Home Screen, since Playwright's WebKit emulates no notch or
  safe-area insets (Chromium's CDP override stands in for the tests).
- Aspect-adaptive slides (decision 77): a slide sized to the screen's
  aspect would leave no bars at all on a 16:10 or 4:3 screen, but its page
  breaks would depend on the device, and followers, the presenter window
  and links address slides as `<section-id>/<n>`. It needs one shared
  aspect per talk (the presenter's, sent to followers) before it can be
  considered.
- Whiteboard (decision 110): one board per section, keyed by the
  section id, so renaming the heading leaves the board behind and a
  numbered or positional id (`demo-1`, `slide-N`) can move it to another
  section; a follower cannot close it; closing it keeps the pen that opening
  chose; a pen's eraser end does nothing; the first-pen notice shifts the
  page once. Apple Pencil on a real iPad (Scribble, hover, palm) is untested.
- Follow screens (decision 113): no Full screen button, no wake
  lock and no frame switch on the follow page; the frame follows what this
  browser chose in another docwalk tab.

- Simplification pass (decisions 125 and 126), left as found: `findText` in
  `src/shell/slideSearch.ts` is called only by its own test; `sameList` in
  `mirrorFeed.ts` and `mirrorStore.ts` and `sectionOf` in `annotate/board.ts`
  and `deck/focusTargets.ts` look alike and differ in an edge case; unused CSS
  rules were not looked for; `shell/appCommands.ts` takes about 27 values from
  App to build the palette and More menu lists. First-load candidates measured
  and left are in row 126. On a 4-core machine with two Playwright workers,
  `e2e/mirror.spec.ts:100` and `e2e/diagram-tour-mirror.spec.ts:104` failed once
  on `main` before the pass and pass alone with `--workers=1`: a race to find
  (CONTRIBUTING, Picking up work 5).

- Pan and zoom in the focus views (decisions 127 and 128), built and tested
  with synthetic events in Chromium only. Owed, by hand: a Mac trackpad
  (two-finger scroll pans, a pinch feels proportional; the factor is
  `exp(-deltaY * 0.01)` with 10 px per event at most) in Chrome, Firefox and
  Safari; whether Safari sends both `gesturechange` and `ctrlKey` wheel events
  for one pinch, which would zoom twice; an iPad and a phone. On a touch screen
  the code and table views allow native panning (`touch-action: pan-x pan-y`),
  and a browser that takes two moving fingers for a pan sends `pointercancel`,
  which would end the pinch after a few moves: if so, those views need
  `touch-action: none` and their own one-finger scroll. iOS gesture events may
  carry no `clientX`, and the zoom then centres on the top left. A code or
  table view that starts with no room to scroll drifts a few pixels under the
  pointer until it can scroll. The app shell grew 0.9 kB (433.0 kB gzip).

- Focus views in the document view (decision 129): when the view closes
  because the document is rendered again or the reader leaves the document
  view, keyboard focus lands on `<body>`, not on a block (nothing stays inert,
  and Tab and the shortcuts work); the built app's test opens a diagram only,
  the other kinds rest on browser tests; a `<summary>` or a blocked image's
  placeholder inside a table does its own action and opens the table view too,
  as on a slide; `e2e/document-mode.spec.ts` ran on Chromium here, Firefox and
  WebKit in the fork's CI.

- Presenting bar and hint on narrow screens (decisions 133 and 134, accepted
  by the owner on 2026-11-13):
  under 1000 px of pane width the bar keeps one row (menu for four tools, icon
  Exit, no address). While shown it covers the slide's title on a phone; if
  that bothers on a real iPhone, the owner's fallback is the bar at the bottom
  edge. The width is read from the deck pane, not the bar's
  head as row 133 says, because a container cannot change its own padding.
  Chromium with touch emulation only: WebKit, Firefox, a real iPhone and its
  safe-area insets are untested, and iOS fonts may set the counter wider (21 px
  spare at 667 px with three digits). A talk of only full slides never shows
  the hint. DESIGN.md still describes the More tools menu for the edit preview
  only. For decision 135 the owner chose "taşma uyarısı" (2026-11-13); the
  message file, the glossary row and the e2e check use it now. The hint
  counts text that is `visibility: hidden` as content, which keeps it off
  reveal.js fragments not yet shown; a slide change during its 5 s can leave
  it over the next slide's content; with the whiteboard open it is measured
  against the slide under the board. On touch the tooltip never opens, so the
  icon Exit shows no Esc hint there. With Exit's tooltip open, Escape exits
  through Exit's own action and focus lands on the deck.
- Done 2026-12-23 (`deps/playwright-1.66`): Playwright left 1.64.1 for
  1.66.0. 1.65 drove a Firefox 159 build that crashed under axe; 1.66.0
  drives Firefox 162, which reads `ariaLabelledByElements` on the share
  dialog's link field. The Dependabot rules that held it are deleted.
  Its WebKit (build 2405) collapsed the deck pane when the controls hid; the
  pane now has an explicit height. Open: whether a released Safari does the
  same without the fix, and a small reproduction to report to WebKit.
  `docs/research/2026-12-03-firefox-159-aria-crash.md`.
- Done 2026-12-23 (`deps/2026-12-23`): the follow-up on Paraglide 3. 3.5.1
  gives Vitest and `vite dev` locale modules again and keeps virtual modules
  for `vite build`. The build stays on the plugin's default: pinning
  `message-modules` would save 2.9 kB gzip of 432.0 kB.
  `docs/research/2026-12-04-paraglide-3.md`.
- Dependencies held on 2026-12-23: Mermaid 13.0.0 is a major published on
  2026-12-16 and changes how plugins and diagrams register; read
  `remoteImages` and `mermaidFetches.test.ts` against it before taking it.
  DOMPurify 3.5.2, Shiki 4.8, TypeScript 7.1, fast-check 5, Stryker 10.2 and
  @codemirror/view 6.44.4 were younger than 7 days.
- The second half of the 2026-12-24 bug hunt (decisions 227 to 231,
  `fix/bug-hunt-2`) leaves these open:
  - Report reveal.js's uncleared interval upstream with the patch in
    `patches/` (the owner's step), and drop the patch at the version that
    has the fix.
  - One replaced deck stays in memory for as long as a document is open: the
    marks layer's observers close over the controller they were made with
    (`src/annotate/useSavedMarksLayer.ts`). It does not grow. A helper
    function did not help, because the minifier inlines it.
  - A file deleted on disk and saved again comes back with `\n` line endings
    and no byte order mark.
  - A switch between CodeMirror and Monaco starts a new undo history.

- Done 2026-12-24 (`feat/drafts`, decisions 237 to 239; they wait for the
  owner): a list of drafts in place of the one slot. Tests:
  `src/share/draft.browser.test.ts`, `e2e/drafts.spec.ts` (three engines).
  Open:
  - Deleting a draft leaves its comments and saved marks in the browser. Two
    drafts can share them (after a paste over a whole draft, or two tabs on
    one draft), so a delete has to ask who else uses the key.
  - An agent that rewrites most of a document on each write leaves a draft of
    each version, and 30 drafts is the limit.
  - The slot of before (`docwalk.draft`) is still read, for old browsers'
    text and because `docwalk-check` hands its document over in it.

- Left open by the bug hunt of 2026-12-24 (`fix/bug-hunt`):
  - Not verified: swipes on a real phone, iOS Safari first. The tests drive
    Chromium's touch input; Playwright cannot swipe in WebKit or Firefox.

- Left open by the third bug hunt of 2026-12-24 (`fix/bug-hunt-3`):
  - A link to another site opens in docwalk's own tab, on slides, in the
    document view, on the map and on follow screens, and ends the talk
    (present, click `[x](https://example.com/)`). A new tab would keep it; the
    owner's call (decision 232).
  - The HTML file leaves out each picture, docwalk's own and remote ones the
    reader loaded, and PowerPoint and the PNG images leave out the loaded
    remote ones. The alt text stands there, and the menu says "Downloaded"
    with no word about it, against 221's idea. A slide that overflowed because
    of the picture keeps its "Does not fit" note. Export a deck with
    `![x](/chart.png)` as HTML to see it. Putting pictures into the file needs
    a size limit and, for remote ones, a host that allows it.
  - A picture wider than a slide (a 2,880 px screenshot) is not scaled: the
    slide says "1728 px too wide" and scrolls, and a PDF or a PNG shows its
    left part. GitHub scales it. Rule 3 forbids a global shrink; a picture
    scaled to the slide's width, as a diagram is, needs a decision.
  - `![x](data:image/png;base64,…)` shows its alt text and a broken picture:
    GitHub's schema drops the address. GitHub shows none either, but rows 222
    and 223 speak of `data:` pictures as if they loaded.
  - "Show map" and "Show document" from the command palette leave the focus on
    the page, so arrow keys do nothing until a click or many Tabs: Ctrl+K,
    "Show map", Enter, Arrow Down. The pane should take the focus, once the
    map's code is there and the palette has given its own focus back.
  - Several files dropped at once open the first and say nothing about the
    rest. A dropped zip or folder gets "Choose a .md, .markdown or .txt file",
    though the Files menu imports a zip.
  - Ctrl+P on the slides, the editor and the map prints the window
    (decision 235).
  - Right-to-left text (decision 234): table cells, the outline, the
    breadcrumb, the agenda and both editors keep the left-to-right order.

## Next up

### 1. Map mode: the whole document on one zoomable canvas (decision 136)

The owner's idea (2026-11-09), designed with the owner on 2026-11-13: besides
slides and the one-column document view, a "Map" view (Turkish "Harita") shows
every section on one large canvas, the way Prezi does. You zoom out to see the
whole document and in to read a section; presenting moves the camera from
section to section. Decision 136 holds the settled design; build it from there.
A large feature: plan it as weeks, built in the steps below, each on its own
branch with a failing test first.

Settled (decision 136):

- **Layout from the headings only:** one column per `##` section, its `###`
  parts stacked inside. No new Markdown syntax (rule 1).
- **Frames grow with their content.** No pagination; a block taller than the
  screen opens in the focus view (decision 129's wiring, `src/deck/focusWiring.ts`).
- **Route and roaming:** arrow keys follow document order with a smooth camera
  move (instant under `prefers-reduced-motion`); mouse and trackpad roam with
  decision 127's pan and zoom; one key zooms out to the whole map.
- **Followers** follow the presenter's section by default, may roam, and have
  one key back to the presenter. Use the signed room messages (73, 88, 103);
  a section address (rule 7), not a camera position, is what is sent.
- **First version:** reading and presenting only. Not in it: the pen on the
  canvas, dragging frames, export. Those are later rows.
- **Name:** "Map" tab beside Edit and Document; not "Canvas" (decision 54) or
  "Overview".

Suggested steps:

1. Done 2026-11-16 (decisions 139 to 141): `src/map/layout.ts`. `mapPlan`
   sections the document at its own level `L` and at `L + 1`, with the deck's
   cover and with every heading above `L` kept as a frame; `mapColumns` opens a
   column at each heading at `L` or above and stacks the rest; `placeFrames`
   turns measured heights into rectangles (1280 wide, at least 720 tall, gaps
   64 and 192). Nothing uses it yet. The sample document gives 23 columns and
   40 frames. Rows 139 to 141 are the lead's reading of 136 and wait for the
   owner. For step 2: `MapFrame` carries id, title and depth only, so the view
   joins back to the plan's sections by id; frames not yet measured are 720
   tall, so later frames in a column move as heights arrive. For step 3: part
   ids and part contents differ between the deck's plan and the map's (`## A`,
   `### X`, a thematic break: the deck has `a, a-part-2`, the map `a, x,
   x-part-2`), so the address mapping must handle parts; a document with
   headings but no slide level keeps the deck's plan.
2. Done 2026-11-16 (decisions 142 to 144): "Map" ("Harita") is a third view
   beside Edit and Document, in the link as `view=map`, in a lazy chunk the
   first load never requests. `src/map/frames.ts` draws one section per frame
   with the slides' pipeline and reports heights; `src/map/camera.ts` is the
   camera as pure functions; `src/map/MapView.tsx` places the frames on one
   layer and moves it: a wheel pans, Ctrl/Cmd + wheel and a pinch zoom, one
   finger pans, a mouse drag on empty map pans. Diagrams draw only near the
   view. A click or Enter on a block opens the focus view (the part of step 4
   its marks promised). Rows 142 to 144 are the lead's reading and wait for
   the owner. Left open, for the owner or a later step:
   - A wide table or a long code line in a frame is not scrolled in place:
     the map takes every wheel and touch. It is read in the focus view or with
     the keyboard.
   - Zoomed all the way out, the map is not centred and can hang past an edge;
     step 3's zoom-out key centres it.
   - In Turkish at 1440 px the header takes two rows with three view choices
     (143). On a phone the choices are icons.
   - A frame with no heading (content above the first heading, a document with
     no headings) has no accessible name. Diagrams keep Mermaid's natural size
     and are not fitted as on a slide.
   - Fixed in step 3 (146): when the diagram code failed to load, the figure
     stayed empty with no note in the deck, the document view and the map.
   - Chromium only for touch and gestures: real trackpads, Safari's gesture
     events, an iPad and Firefox's wheel are untested. A tap is told from a pan
     by 10 px of movement.
   - For step 3: `MapView` has no way in from outside to move the camera; frame
     ids at `L + 1` and part ids are not deck addresses (140); the outline and
     the current slide come from the deck's plan, which follows the level
     override, and the map does not; arrow keys will meet focused scroll boxes
     and text; a smooth move must stop for wheel or pointer input and will
     trigger diagram drawing on the way.
3. Done 2026-11-16 (decisions 145 to 148): the route. The map has a current
   frame (`aria-current`, a ring about 3 screen px wide at every zoom, a polite
   status "Title, 2 of 40"). Arrow keys, Page keys, Space, Home and End walk the
   frames in document order (`src/map/route.ts`); `0` shows the whole map,
   centred, and `0` or Enter returns; `+` and `-` zoom. A click on a frame's
   heading or empty area goes there; while the whole map shows, any click in a
   frame does. A move takes 300 ms and jumps under reduced motion or in a
   hidden tab; any input stops it. The link keeps the slide address: the map
   reports the deck section that holds the frame's first line and the deck
   goes to that section's first page, so the outline, the status bar and Edit
   follow. Rows 145 to 148 are the lead's reading and wait for the owner. Left
   open, for the owner or a later step:
   - Chromium keeps a failed module request for the life of the page, so a
     diagram whose code did not load cannot be retried there; the note says to
     reload (146, 148). Presenter previews show that note per diagram where
     they showed an error state before.
   - A URL edited by hand to the section the deck is already on does not move
     the map; an outline entry, a palette result or a link does (148).
   - Right-to-left scroll boxes are not handled by the "can this box still
     scroll" rule for arrow keys.
   - Not verified: a real screen reader (the status wording, `aria-current` on
     a labelled section), real touch or trackpad input stopping a move, and
     the browser's `online` event (tested with a synthetic one).
   - Found on the way and fixed: under reduced motion the command palette's
     search box got no focus after focus had moved without a key or pointer
     (a screen reader, `focus()`); the reduced-motion rule now sets
     transitions to 0s (`src/styles.css`). React Aria's `runAfterTransition`
     loses a nested `transitioncancel`; worth reporting upstream.
   - For step 4: the laser draws in slide coordinates; a frame is a
     `.docwalk-slide`, but the layer is scaled and moved. For step 5: the map
     takes a `request` prop (`{ sectionId, seq }`) that always moves it, and
     `current`, which moves it only when the deck section changes.
4. Done 2026-11-16 (decision 149; the focus view is 144): the map's own laser
   (`src/map/laser.ts`). `L` on the pane or the palette switches it, Escape
   switches it off; a dot with the slides' fading trail is drawn over the pane
   in screen pixels. While it is on, a mouse, a pen or one finger points and
   does nothing else; two fingers, the wheel and the route keys work as
   before. Row 149 is the lead's reading and waits for the owner. Left open:
   - The Present button still opens the slides: a map is presented by sharing
     the window. Presenting the map full screen needs a row.
   - The phone remote's laser shows nothing on the map.
   - Not verified: a real pen, a real finger (long press, the finger left down
     after a pinch), Safari's gesture events with the laser on, and
     `cursor: none` in Firefox and WebKit.
5. Done 2026-11-16 (decision 150): followers on the map. The signed state
   carries an optional `view: "map"` while the presenter is on the map; a
   follow screen then shows the map on the frame of the presenter's section
   and moves with it, and shows the slides again when the presenter leaves the
   map. Any pan, zoom, route key or click on the follower's map starts a roam;
   a "Back to presenter" button or Escape ends it. Nothing is sent by a
   follower. Row 150 is the lead's reading and waits for the owner. Left open:
   - Only the section is sent, so a follower sits on the head frame of the
     presenter's column while the presenter reads a `###` frame of it, and
     stays behind when the presenter clicks a frame whose section the
     presenter's own choice of sections leaves out.
   - The laser, marks, whiteboard and the presenter's focus views are not
     shown on a follower's map (150).
   - The follow bar keeps saying "Following the presenter" during a roam: it
     is the connection's status. The roam is said by the map's status only.
   - A document too long for the room's link (the sample is) cannot be
     followed at all, with or without the map.
   - Not verified: Firefox and WebKit beyond CI, a real second device, and a
     phone or tablet as the follower.

Done means: a browser test per step, the end-to-end suite on Chromium,
Firefox and WebKit, axe on the map view, before and after screenshots of the
sample document on desktop and phone, and a hand check on a Mac trackpad and
an iPad recorded here.

Review of the merged PR #7 (2026-11-16): three reviewers read it for
correctness and fit to 136, for security, and for code nobody needs. No high
finding; CI green on all three engines.

**Who does what (owner, 2026-11-16).** Map mode stays with the contributor who
built it, working from their fork: everything under "Map: to do" below. The
lead works outside `src/map` meanwhile: the replay guard below, the "CI speed"
follow-up and "Next up" 2. So that decision numbers do not clash again, map
rows take 152 to 169 and the lead's rows 170 onward; a number left unused in a
range stays unused.

**Map: to do, in this order.** Each item is its own branch or series of
commits: a decision row first where a rule changes, then a failing test, then
code; the e2e suite on Chromium, Firefox and WebKit; a pull request from the
fork, merged with a merge commit.

1. Done 2026-11-25 (decisions 151 and 174; the lead's rows 152 to 155):
   - One column down the page (174): `placeFrames` stacks every frame at
     x = 0 in document order, a frame gap inside a section's group and a
     column gap between groups; `0` fits that column. Review found that a
     diagram drawn above the frame being read pushed it off screen (the
     sample's API heading went 400 px above the pane), so 155 keeps the
     current frame, or the first frame in view, in place when the frames are
     placed again.
   - The phone remote walks the map (152): while the map shows, a step goes
     to `MapView`'s `step()`, the arrow keys' move, `###` frames included; a
     step the map could not take (its chunk not loaded) turns the deck. An
     open code, table or image view closes only when the step moves.
   - Followers and links name the frame (153): `?frame=<id>` beside
     `view=map` and an optional signed `frame`, only for a frame that is not
     its column's head; a stale or foreign frame falls back to the section's.
     A state too large for the relay goes out again without the document
     link and keeps its frame (179 took out 153's second retry).
   - "Present the map" (154): a 44 px button in a bar above the pane (178;
     first over a corner of the pane) and a palette entry;
     the page root in full screen with the map pane alone, `view=map` kept,
     the screen awake. Exit, Escape or leaving full screen return to the map
     view on the same frame; an Escape for a dialog or the laser goes to it
     first. While presented a resize refits only until the presenter pans or
     zooms by hand.
   - Done since, in item 9: the agent's next and previous, the frame's title
     on the phone, and full screen ending with the presenting. Done
     2026-12-10 in PR #17 (decision 159, the lead's reading): a
     presenter reloaded with `?view=map&frame=<id>` who reopens the room
     before the map has drawn sends the link's frame, so followers stay on
     it, and the phone gets the frame's title once the map reports. The
     link's frame stands in only while the deck is on the link's section and
     only for a heading the deck plan places there; the host now sends when
     the map's frame or its title changes. Three e2e tests in
     `e2e/map.spec.ts` hold the map back across the presenter's reload, on
     the chunk in Chromium and Firefox and on the map's stylesheet in WebKit,
     which takes a reloaded page's scripts from its memory cache past
     Playwright's routes. Left: with `?sections=`, a
     link frame in a section the presenter left out gets no stand-in, so
     followers see the head first, as before. Not verified: Firefox's and
     WebKit's own Escape in full screen beyond CI, a real phone, tablet or
     second device.
2. Done 2026-11-25 (decision 156): `MapView` uses `isTextEntry`; one
   `TAP_SLOP` of 10 CSS px in `src/deck/tapSlop.ts` serves the map and the
   focus view, and both pan at 10 px or more.
3. Done 2026-11-25: `src/annotate/laserTrail.ts` holds the trail's duration,
   size, stroke and fade for the slides and the map; the map chunk still has
   no drauu.
4. Done 2026-11-25 (decision 157, refined by 176 in item 9): no new diagram
   is queued while a frame shows narrower than 320 CSS px, so the whole map no
   longer asks for every diagram; the pointer move listener reads the pane's box only for a tracked
   finger or a drag. An active pinch is still re-applied on any pointer's
   move, a mouse's included.
5. Done 2026-11-25 (decision 172): the signed `view` is any name of one
   lowercase letter and up to 23 letters or hyphens; a follower shows the map
   for `"map"` and slides for any other, keeps following, and the follow bar
   shows a fixed note, wrapped on a phone, that a reload shows the newer
   view.
6. Done 2026-12-10 in PR #17 (decision 158, the lead's reading;
   waits for the owner): moving frames by hand, as in Apple Freeform. An
   "Arrange frames" toggle in the map's bar and the palette; a mouse, pen or
   one finger drags a frame past the tap slop, and the arrow keys move the
   current frame by one frame gap (WCAG 2.5.7), or past an earlier frame in
   its way when there is room beyond it; each move is stored at once.
   A frame dropped over an earlier one is pushed down; nothing else moves
   during a drag. Places are viewer state per document in IndexedDB
   (`docwalk-map`, at most 500), never in the Markdown, the link or the room:
   followers, links and exports see the plain column, and 153 is unchanged.
   "Reset layout" in the bar, or "Reset map layout…" in the palette, asks in
   a dialog first. A move made before the stored layout's read lands merges
   with it; reads, writes and deletes of one document run in order, across a
   gap in the document key too. `0` fits the box around every frame. The app
   shell grew by 0.4 kB gzip (433.8 to 434.2 kB). Questions for the owner:
   a mode or always-on dragging from a heading (145); `0` fitting the whole
   box or 190's column width; the slot a moved frame leaves staying empty or
   closing up; frames only right of and below the origin; followers never
   seeing a layout; a dialog before reset or an Undo notice; the words
   ("Çerçeveleri yerleştir", "Yerleşimi sıfırla"); a Shift + arrow step;
   a layout following a workspace rename or travelling in the zip export.
   Two reviews of PR #17 led to fixes on `fix/pr17-follow-ups` (2026-12-23):
   an arrow's move survives a reload on all three engines, a layout that
   cannot be saved lasts for the page and not for one visit to the map, a
   dragged frame stays under the pointer while the map changes, and the
   status says where the arrows took a frame. A part whose code does not load
   no longer blanks the page (206, waits for the owner).
   Left: a reset confirmed while one document gives way to another clears
   the frames on screen but keeps the first document's record, and arrange
   mode does not block a long press's context menu as the laser does. Not
   verified: real touch and pen devices (synthetic PointerEvents skip
   `touch-action`), Firefox and WebKit beyond CI.
7. Optional simplifications. Still open: the diagram reload retry beyond row
   146's visible note (needs a row, since 147 and 148 chose it; Chromium keeps
   a failed module request for the life of the page, so a retry there needs
   another URL). Done 2026-11-25: the helpers the map's browser tests shared
   moved into `src/map/testMap.ts` (152 lines fewer; each file's own mount
   harness stays, their props differ). Done 2026-12-10 in
   PR #17: the camera no longer guards against NaN, infinities
   or 1e15-sized values, which no caller can send. Panes come from
   `clientWidth` and `clientHeight`, the map's box from `placeFrames`, and
   points and deltas from browser events, whose constructors refuse
   non-finite numbers. The guards real input reaches stay: a pane or map of 0
   by 0, fingers on one point, `SCALE_FLOOR`, Safari's gesture factor and the
   NaN pointer `local()` gives. `camera.ts` went from 338 to 295 lines and
   `camera.test.ts` from 740 to 661 (most of the 285 test lines guarded inputs
   callers do send); the property tests draw measured values. 158's camera
   helpers added 30 and 67 lines to them since. `route.ts` keeps
   guards of the same kind (`sound`, `half`, `progress`), and `SCALE_FLOOR`'s
   comment still describes the side-by-side layout.
8. Done: the owner accepted rows 139 to 150 on 2026-11-16; 151 refines
   136, 142, 145, 149 and 150.
9. Done 2026-12-03 on `fix/map-followups` (decisions 176 to 179): what the
   review of PR #10 found, and two choices the owner made that day.
   - Diagrams at the reading scale (176): a frame fitted to a pane narrower
     than 368 px is under 157's 320 px, so no diagram drew on such a phone.
     The threshold now applies only below the pane's fitted scale.
   - A choice of sections (177): the map maps its frames to the sections the
     deck presents, so a frame in a section left out is named in the link and
     in the room's state, and followers land on it.
   - One state per move: a step or a click that changed the slide and the
     frame sent a first state with the old frame. The app keeps the map's
     report as it arrives and the presenter's host reads it when it builds a
     state; a remote's step or goto sends one state after both have moved.
   - A remote's goto to the section already current takes the map off a `###`
     frame to that section's frame, as 152 says.
   - "Present the map" sits in a bar above the pane and covers no frame; on a
     phone the outline's button shares that bar (178). Presenting that ends
     by a palette command leaves full screen too, for the map and the slides.
   - Owner's choices (179): `docwalk-mcp` has `next_slide` and
     `previous_slide`, the phone's step; on the map the phone shows the
     current frame's title.
   - Trims from the size review: 153's frame-dropping retry and its tests,
     nine app-level present-map cases that `e2e/map.spec.ts` runs for real,
     the camera helpers `MapPresent.browser.test.ts` copied, the second slug
     pattern in `remote/crypto.ts`, and the laser constants' test-only
     re-exports. `src/map/testMap.ts` is out of the app's tsconfig and the
     Stryker run; the production build never held it.
   - Left, in the map: moving frames by hand (item 6, done since with 158). The owner's call,
     since either changes 153: the head-frame special case (a link or a state
     names a frame only when it is not the one its section's address opens)
     and the two paths a frame takes out of the map (`onFrame` beside
     `onCurrent`, and the report kept both as state for the link and in a ref
     for the room). Done 2026-12-10 in PR #17: Exit on the slides
     and Exit on the presented map share one Escape handler,
     `useExitEscape` in `src/shell/useExitEscape.ts`; each button keeps its
     markup and icon form (133, 191), and the app shell stayed at 433.6 kB.
   - Found on the way, fixed since on `fix/palette-o-key` (b34affe): while the
     slides were presented, an O typed in the command palette opened the slide
     overview and never reached the search box ("Show map" read "Shw map").
     React Aria's Autocomplete copies each key typed in the box onto its menu;
     the O shortcut, unlike the pen letters, did not skip keys inside an open
     dialog or menu, so it claimed the copy and the cancel reached the box.
     Also fixed since: in `src/remote/remote.browser.test.ts`, "a step
     that takes the deck to another section is answered by that move's state
     alone" counted states 50 ms after the phone's first one, while the answer
     to its second hello (111) comes about 250 ms later; it failed once in
     four full runs on a machine loaded to 10 on 4 cores, and on `main` too.
     The map's step tests now join through `answeredPhone`, as 175's
     countdown tests do. On a 390 px phone the bar leaves the section's title
     about 60 px, so most titles are cut short.
10. Done 2026-12-04 on `feat/map-fit-width` (decisions 190 and 191): the map
    part of the owner's answers in 188.
    - `0` shows the column at the pane's width, the reading scale, from its
      first frame, in place of the strip about 16 px wide that fitted the
      sample's 40 frames to the pane's height (190). `0` again or Enter
      returns to the current frame; a pan or zoom still ends the whole map,
      and zooming out by hand still reaches the whole column. `fitAll` went.
    - A frame whose map section is its heading alone (a `##` over `###`
      parts, an empty heading above the column level) is as tall as its
      content; the others keep the 720-unit minimum (191). The sample has
      five: Goals and non-goals, Failure handling, Appendix, and two in the
      appendix. A section whose body is only a comment keeps the minimum.
    - At 640 px or less "Present the map" is a 44 px icon named by its
      words, so the bar leaves the section's title more room; Exit keeps its
      word (191).
    - Left: where `0` puts the column is this branch's reading of 188 (the
      document's start, not the current frame's place); the owner may want
      the other. Not verified: a real phone or tablet.

**Outside the map (lead).** Found by the security review, older than the map:
a follower's replay guard counts per sender id, and every presenter
connection gets a new one, so recorded presenter states from earlier
connections replayed once per follower, and with the map a replay could
switch a follower between the map and the slides. Fixed on `fix/replay-epoch`
(decision 170, 2026-11-16, merged in 5ac242c): the presenter's sender id starts with
the connection's epoch, which it signs, and followers, phones and agents drop
signed frames from an older epoch. The tab keeps the epoch rising across
reloads in `sessionStorage`, so a clock set back cannot freeze followers.
Six tests replay an earlier connection's frames (five in
`src/remote/remote.browser.test.ts`, one in `mcp/src/room.test.ts`). Gate:
`pnpm check` green (3674 tests, 36 Worker tests); the room specs (remote,
remote clock, mcp, follow frame, mirror, mirror focus, diagram tour mirror,
whiteboard, shapes, stylus) pass on Chromium (39), Firefox and WebKit (36
each, the 3 CDP pen tests skipped), and the map's follower tests on all
three (9). Still open, as 170 says: a follower that has just joined or
reloaded takes an earlier connection's frames until the presenter's first
frame reaches it.

### 2. A real-device UX pass, and what the review of PR #5 left

The code review is done (2026-11-11): three reviewers read the focus views
and tour, the whiteboard, stylus and saved marks, and the countdown and
comments. Decision 132 lists the thirteen defects fixed. Found and not fixed,
smallest first; each needs a failing test before code:

- Code colours on WebKit: fixed 2026-11-16 (decision 173). A page opened
  straight on its document coloured the first line of its first `ts` block as
  one token, because compiling the grammar outlasted Shiki's 500 ms per line.
  The worker now tokenizes a fixed warm-up text once per grammar as it loads,
  with no limit; document blocks keep the limit. `e2e/highlight.spec.ts`
  opens the document by link: red 3 of 3 on WebKit before, green 20 of 20
  after, on a machine loaded to 9-12 on 4 cores.
- Flaky marker test, fixed 2026-12-03 (decision 175): `e2e/comments.spec.ts`,
  the marker on a scaled slide, failed 4 of 40 on two busy cores on
  2026-11-17, always at the marker-position poll.
  `src/comments/slideMarkers.ts` drew new buttons on every layout, so the
  poll could read the box of a button already removed, and a keyboard user
  on a marker lost focus whenever the slide scaled again. A layout now keeps
  the button of a heading that stays marked. On two busy cores the test
  passed 40 of 40 before and after the fix on Chromium and on WebKit, so the
  race did not show at that load; with the stage's style rewritten every
  5 ms during the poll, it failed 37 of 40 before and 0 of 40 after on
  Chromium. Also seen only in this container, not fixed: Firefox's fraction
  check at `e2e/math.spec.ts:95` overlaps by 1.5 px against 1 allowed (5 of
  5 on `main` here; CI passes it).
- Flaky countdown test, fixed 2026-12-03: `src/remote/remote.browser.test.ts`,
  "a change goes out at once" (decision 112), failed once in the full `pnpm
  check` with one countdown message more than it counted (expected 2, got
  3). It started counting 300 ms after the phone's first state, and the
  presenter answers the phone's second hello (decision 111) at the end of a
  250 ms window, so under load that answer landed after the count began.
  The test, and "a countdown that someone else sends" with the same race,
  now wait until the phone holds both answers. Alone on two busy cores it
  passed 40 of 40 before and after; with the hello window stretched to
  400 ms the old tests failed 9 and 10 of 10, the new ones 0 of 10.
- Comments: done 2026-12-03 (merged) (decisions 171 and 185).
  A comment remembers when its text last changed: `update` sets `edited` when
  the text changes, and the first resolve of a comment nothing has touched
  sets it to `created`, since 171 alone left such a comment reading "edited"
  after a reopen (185). The panel shows "edited" from the field and keeps the
  old rule for a comment without it. The sidecar, the link, IndexedDB and
  merges keep it, bounded by `updated`; saving the text a comment already has
  changes nothing. Text typed in the panel now survives presenting: the panel
  stays mounted, closed, while comments are off.
- Flaky whiteboard test, fixed 2026-12-03 (decision 187): CI's WebKit failed
  `e2e/map.spec.ts:135`, which presses W right after the slide count shows,
  with no board open. The annotation layer comes up 10 to 220 ms after that
  (412 ms on WebKit with two busy cores), and W pressed before it did nothing,
  so a presenter's press was lost too. W and the toggle now leave a request
  the layer takes when it comes up. On two busy cores the test passed 40 of
  40 on WebKit before the fix and 40 of 40 after. With a 1.5 s delay built
  into the layer's start it failed 10 of 10 on each engine before and passed
  10 of 10 after; under the same delay three `e2e/whiteboard.spec.ts` tests
  and the board test in `e2e/export.spec.ts` failed before and passed after.
- Flaky test, found 2026-12-03, fixed 2026-12-04 on `fix/present-focus`:
  `e2e/present-frame.spec.ts:234` (the deck's focus ring) failed once on
  `main`'s Chromium CI (run 47212731028): after Tab and Shift+Tab the deck was
  not focused. It passed 10 of 10 locally and 40 of 40 pinned to two busy
  cores. Cause: Present focused the deck only once full screen answered. When
  that answer landed between the test's Tab and Shift+Tab, it pulled focus
  back to the deck, and Shift+Tab then went to the bar's last control (75).
  Pinned to two busy cores, with full screen answering at the first Tab's
  keyup, the old build failed 10 of 10 at that step and the fixed one passed
  10 of 10; with full screen 300 ms late, or a random 0 to 300 ms late, both
  passed 20 of 20, since the late focus came after both keys. Present now
  focuses the deck as the view switches and leaves focus alone when full
  screen answers.
- Flaky candidate, found 2026-12-03, not reproduced: `src/App.browser.test.ts`,
  "pen marks across a deck rebuild" (line 190) expected the pen layer and got
  -1 once in the full `pnpm check` at load 17 on 4 cores; it passed 5 of 5
  alone. On two busy cores it passed 40 of 40 alone, and in the whole file
  20 of 20. The layer's start is not the cause: with the 1.5 s delay above the
  test still passes, since `penLayerOn` waits for the layer. Another test file
  switching the language is not either: Vitest's browser files do not share
  `localStorage`, so no `storage` event crosses between them. A -1 at line
  190 needs the layer off the deck pane after `penLayerOn` saw it, which only
  a second rebuild of the same deck explains; nothing found starts one.
  Still not reproduced on 2026-12-04, with three browser files at once as
  `pnpm check` runs them (the pinned runs above started one file at a time,
  see `docs/research/2026-12-04-load-flakes.md`): 0 of 65 runs on two busy
  cores at load 7 to 23, and a probe copy that logs every rebuild and layer
  move passed 25 of 25. Typing makes one rebuild; the layer leaves the deck
  for about 200 ms and is back before `penLayerOn` returns. Also ruled out: a
  dependency of the deck's rebuild effect changing, a null document, a
  section or level change, a comments reload (that fails at line 193 with 0),
  and throttled frames.
- Flaky tests under load, fixed 2026-12-04 on `test/load-flakes`
  (`docs/research/2026-12-04-load-flakes.md`), each counted in runs of the
  four files on two busy cores, three files at once, before and after:
  - `pacing.browser.test.ts`, "pause holds…" (1 of 5 before, 0 of 60 after):
    `advanceTimersByTimeAsync` waits a real timer turn per fake timer, 720
    turns for eight minutes, past 15 s under load. `tick` fires them with
    `advanceTimersByTime`.
  - `presenter.browser.test.ts`, "a long document" (5 of 5, 0 of 60): the
    fake audience never answered the window's hellos, so a build longer than
    5 s read as "Disconnected". It now answers them as `startPresenterBridge`
    does.
  - `highlight.browser.test.ts`, "cpp blocks are coloured" (2 of 5, 0 of
    50): a cold cpp grammar took up to 5.5 s to load against the 5 s
    highlight wait, and the worker watchdog stopped the worker mid-load. The
    test loads the grammar first; decision 201 keeps the watchdog off loads.
  - `presenter.browser.test.ts`, "previews go through the same sanitizer…",
    found on the way and only with eight spinners (14 of 47 before, 0 of 15
    after; 0 of 25 with four): the preview waits for its image `x`, a
    request to the Vitest server that took up to 1.03 s against a 1 s poll.
    The test waits for that request's answer, then for the preview.
- Highlighter and straight line, built 2026-12-23 on `feat/highlighter`
  (decision 205, merged; the row waits for the owner): H draws a 28 px
  see-through stroke, S a line that Shift holds to 45 degree steps. Both are
  mirrored, saved and exported. `e2e/shapes.spec.ts` covers them. Open: two
  separate strokes over each other still add up; the tint on a real
  projector and paper printed from Firefox and Safari are unchecked.
- Flaky follower zoom, fixed 2026-12-23 on `fix/follower-zoom` (decision 211,
  `docs/research/2026-12-23-font-wait.md`): `e2e/mirror-focus.spec.ts:299`
  failed on CI's Firefox (5 of 27 here under load). A product fault: the deck
  measured before it had asked for its fonts, so a follower opened the code
  view at another Fit and cut its pages elsewhere than the presenter (up to
  27 of 42 pages). Open, found 2026-12-24 beside decision 221: two waits
  outside the slides have no limit, Excalifont in `SketchDialog.tsx` and the
  code of an exporter on its first use.
- An image that never answered kept the deck closed, fixed 2026-12-24 on
  `fix/image-wait` (decision 223; the row waits for the owner). Open: an image
  loaded with a click on its slide still changes no page breaks (since
  2026-12-24 its slide says what no longer fits), and the next build blocks it
  again; the document view and the map leave the place of an
  image that is still loading blank.
- Mixed diagrams, fixed 2026-12-24 on `fix/mermaid-race` (decision 216,
  merged): the hidden deck and the document view or the map parsed into
  Mermaid's shared state at once, so Git graphs and architecture diagrams
  showed an error and other types could show another diagram's title or nodes.
  Diagrams now draw one at a time. Open: the owner has not confirmed the 20 s
  limit; Mermaid 13.0.0 (2026-12-16) drops the `mermaidAPI` that docwalk
  parses and draws with, so the upgrade needs another way to refuse remote
  images.
- Diagram text the sanitizer removed, fixed 2026-12-24 on `fix/diagram-text`
  (decision 218; the row waits for the owner): event modeling boxes, text in
  Venn sets, architecture icon text, journey section titles, formulas in
  sequence and class diagrams, and nodes with a `click` or `link` line. Open:
  - In WebKit an event modeling diagram whose box has data shows the error
    note ("svg element not in render tree") and its source. Mermaid measures
    an empty line as 0 by 0 there and throws; to report upstream.
  - A diagram's link (a `click` or `link` line) does nothing in docwalk, and
    no note says so. Decision 220 recommends a Links button in the diagram's
    focus view that lists them; it waits for the owner and is not built.
  - A label set smaller to fit its box does not count for "too small to
    read", which goes by the diagram's scale.
- Flaky math tests, fixed 2026-12-23 on the same branch: "the next formula
  draws on a new worker" (`mathRender.browser.test.ts`) and "a formula after
  one that overran still draws" (`math.browser.test.ts`) gave a healthy
  formula 50 ms; both now use the app's 500 ms (3 and 1 of 12 runs with eight
  spinners before, 0 of 12 after). Two tests in `mathHostile.browser.test.ts`
  allowed a refusal 200 ms (12 and 9 of 12, and once in a full check); they
  now check that Temml never built the formula (0 of 12).
- Flaky candidate, found 2026-12-23: `src/render/highlight.browser.test.ts`,
  "keywords, strings, comments and numbers each get their own colour", failed
  1 of 12 runs at load 27 with eight spinners on two cores, after 12.5 s.
- Seen once, 2026-12-24, at load 11: `mermaidLayout.browser.test.ts` drew its
  flowchart but found no `dagre-` entry among the page's resource timings. The
  timing buffer was not full (88 of 250 entries), and 12 copies of the test
  beside the same heavy files all passed. The cause is unknown.
- Flaky candidate, found 2026-12-24: `e2e/editor-choice.spec.ts`, "a pick
  made in one tab switches the other open tab", on WebKit at load 18: Monaco
  was not up after the default 5 s in the second tab (0 of 4 when run again
  at load 16).

- Line numbers in the code focus view, built 2026-12-23 on
  `feat/line-numbers` (decision 204, merged; the row waits for the
  owner): always on, in the code focus view alone, pinned at the start edge
  with the bar of a mark. `e2e/focus-view.spec.ts` checks the copy, the
  sideways scroll and forced colours on three engines. Open: a real phone,
  Safari on iPhone, a screen reader and Windows' contrast themes; a listing
  with an image taller than a line shows the image's top beside the number
  when it scrolls sideways.
- Comments on selected words, built 2026-12-23 on `feat/text-comments`
  (decision 208, merged; the row waits for the owner): on slides and in
  the document view, by a button beside the selection, Ctrl/⌘+Alt+M or the
  palette; the words are tinted without touching the page.
  `e2e/text-comments.spec.ts` covers three engines,
  `src/comments/useTextComments.browser.test.ts` the button and the clicks.
  A review on 2026-12-24 found ten faults, fixed on the branch. Open: a real phone,
  where the system's menu and handles sit beside the button; a screen
  reader; Windows' contrast themes; Safari has no caret browsing, so a
  sighted keyboard user there cannot make a selection to comment on; a
  double-click on a word in a table or code block opens the focus view (87)
  before the word is selected, so there you drag; footnotes take no
  comments on words; Chrome takes up to a second to paint one unwrapped line
  of 100,000 characters with 500 commented words in it, which a link can
  carry; a writer's name can end its `<bdi>` early with U+2069, as an
  orphan's quote could.
- PowerPoint export, built 2026-12-23 on `feat/pptx-export` (decision 207,
  merged; the row waits for the owner): Export › Download PowerPoint and
  the palette save one `.pptx` with a 2x picture and a title per slide; a
  second item adds the speaker notes. `src/export/pptx.browser.test.ts`
  unzips the file and follows every relationship; the parts passed the
  ISO/IEC 29500 schemas, python-pptx and LibreOffice by hand. Open: nobody
  opened a file in PowerPoint, Keynote or Google Slides; how PowerPoint's
  outline, accessibility checker and "use destination theme" treat the title
  above the slide; a Cancel for the PNG export.
- Slide tone and idle cursor, built 2026-12-23 on `feat/presenter-polish`
  (decisions 209 and 210, merged; the rows wait for the owner): an
  opt-in tone on each slide change while presenting, from C4 on the first
  slide to C6 on the last, and a cursor that goes after three idle seconds on
  slides, the presented map and follow screens. A guard against clickers that
  fire twice was left out: nobody has published the fault's timing, so row
  210 waits for a `keydown` log from such a clicker. Tests:
  `src/shell/slideTone.browser.test.ts`, `src/shell/idleCursor.browser.test.ts`,
  `e2e/slide-tone.spec.ts`, `e2e/idle-cursor.spec.ts`. Open: nobody listened
  to the tone, beside a screen reader or at all; Safari on a Mac or iPhone,
  its silent switch included; Firefox with a sound card; a tone for the
  map's frames.
- Loop the deck, built 2026-12-24 on `feat/pdf-notes-loop` (decision 241;
  the row waits for the owner): `?loop=on`, More actions and the palette.
  Tests: `src/deck/loop.browser.test.ts`, `e2e/loop.spec.ts` (three
  engines) and one swipe in `e2e/swipe.spec.ts`. Open: a lobby screen that
  runs unattended also needs the slides to advance on a timer, which docwalk
  has not: a time per slide, a pause a visitor can reach (WCAG 2.2.2), what
  a diagram tour or a black screen does to the timer, and full screen after
  a restart, which browsers allow only after a click or a key. Nobody has
  left a loop running for a day.
- Speaker notes in exports, checked 2026-12-24 on the same branch (decision
  240; the row waits for the owner): the PowerPoint file had them since row
  207, and python-pptx and LibreOffice 24.2 read them back whole. LibreOffice
  refused every `.pptx` until this branch. A PDF gets no annotations, because
  the browser's print dialog writes it. For the owner: a split section has
  its notes on its last PowerPoint slide only, so PowerPoint's presenter
  view shows none on the pages before it. PowerPoint, Keynote and Google
  Slides are still unopened.
- Folder deck, built 2026-12-24 on `feat/folder-deck` (decision 215,
  merged; the row waits for the owner): the Markdown files of one folder as
  one read-only deck, from the folder's menu, the Files menu and the palette.
  An address names its file (`0003-read-replica~context`), so a file that
  comes or goes moves no other file's slides, marks or shared links.
  `src/sectioning/joinFiles.test.ts` holds the joined text to the files' own
  trees over 300 random folders a run (20,000 passed once), `src/workspace/folderDeck.browser.test.ts`
  covers the disk, and `e2e/folder-deck.spec.ts` the presenter window, a
  follower, a share link and an export. On 2026-12-24 a folder of 200 files
  opened in 4.7 s at 0.7 MB (800 slides) and 10.7 s at 2 MB (2,000) in
  Chromium, with one task of 1.2 s and 3.6 s. Open: a real local folder on
  disk (tests stand in OPFS for it), a phone, a screen reader; a follower and a share link title
  the deck after its first file; two files whose names differ only in how
  Unicode writes an accent share one name in addresses; a file name of 60 or
  more characters with a heading of about 140 is past the 200 an address may
  have, so that slide's link opens the first one; a label inside an image's
  alternative text keeps its brackets; choosing files, comments through the
  deck.
- Front matter, built 2026-12-24 on `feat/front-matter` (decision 217,
  merged; the row waits for the owner): a YAML block at the top of a file is
  a table in the document view and on the map's first frame, and no slide.
  Tests: `src/sectioning/frontMatter.test.ts` (51, two properties),
  `src/shell/frontMatterView.browser.test.ts` (7),
  `e2e/front-matter.spec.ts` (4, three engines). Open: a mapping in braces or
  with `?` keys stays Markdown, a URL in a value is no link (GitHub makes
  it one), and Monaco does not mute the block.
- Eraser (drauu 1.0): fixed 2026-12-03. A drag cut short by a slide change or
  the whiteboard toggle took strokes off the screen and not out of the saved
  record, and left no undo step. `cutShort` in `layer.ts` now ends such a drag
  as if released: one undo step, and the slide's record hears what is left.
  (An eraser click that erased nothing adds no undo step: `layer.ts` hands
  drauu none, 2026-11-14.)
- Fixed 2026-11-14 on `fix/next-up-2`: Start pressed twice with an invalid
  countdown target announces the message each time; an image-only line of a
  code view is named by its alt text (138); a blocked image in the table view
  is no button.
- Suspected items, checked 2026-12-03 on `feat/comment-edited`, each fix after
  a test that failed first:
  - Fixed: a `#doc=…&c=…` link pasted into a tab that showed another linked
    document merged its comments into that document (the e2e test failed 4 of
    4 on Chromium). The comments now wait for the document the link opens.
  - Fixed: two fast edits. An edit that landed after the first edit's render
    and before the comments hook's effect made the first text read as another
    document, and a linked document took a new key. The hook keeps every edit
    no render has shown yet.
  - Fixed: the glow on commented diagram nodes showed while presenting; it now
    clears while comments are off (94) and comes back after.
  - Fixed (186): an IndexedDB open that never answers left comments without a
    key and the annotation layer unbuilt. Each store gives the open 5 seconds,
    then keeps to memory for the page.
  - Built 2026-12-04 on `feat/comment-text-approval` (merged; decisions
    188 and 196): a link or file that carries a comment's id with a later
    `updated` and another text no longer replaces the text here.
    `mergeKeepingLocal` holds the copy back, the notice says so, and the
    comments panel shows the offered text under the comment with "Use this
    text" and "Keep my text", and "Use all" and "Keep all mine" above the
    list. Offers live in the page's memory, one per comment. The same change
    closed a gap in 119: a copy that a held deletion had beaten replaced the
    text of the comment the reader was asked about. Left open, for the owner:
    a newer copy with the same text still moves a comment's anchor, name and
    resolved state at once, and the same link or file opened again offers a
    refused text again.
  - Done 2026-12-04 on `feat/refused-offers` (merged; decision 200): a
    text the reader refused stays refused in this browser. "Keep my text"
    stores a hash of the offered text per comment in the document's IndexedDB
    record, and a link or file that brings the same text again holds it back
    without offering or counting it. A different text is offered as before.
    Without IndexedDB the refusal lasts until the page closes.
  - Fixed 2026-12-10 in PR #17: a stage constructor that throws
    left the page inert under an overlay with no toolbar and no key handler.
    `mountView` in `src/deck/focus.ts` now removes the overlay, clears the
    `inert` it set and rethrows. Listings of 150,000 lines or more, which made
    it throw, open since decision 204. Left: the code stage's window listeners
    stay behind when it throws.
  - Checked 2026-12-10, not a defect: saved marks and an export after a text
    change. The export and the annotation layer both fingerprint the pages of
    the deck on screen (`slideFingerprint`, `src/annotate/markKeys.ts`), never
    the editor text: before the rebuild both use the old deck, during it
    Export is disabled, and after it a slide whose text changed shows and
    exports no marks, as row 105 says. A scratch Chromium probe with the
    rebuild held by a paused clock confirmed the four cases. Found on the way,
    not changed: Print with speaker notes reads notes from the editor's
    latest plan, so in the 250 ms before a rebuild it can print notes the
    slides do not show yet.

- Left by the fixes of 132: a comment stored before 132 under GitHub's old
  `-1` slug of a second heading with an empty slug, or on a diagram node under
  such a heading, now lists as orphaned, because anchors take the fallback id
  from `headingIds` (`src/comments/anchors.ts`); nothing is deleted. Marks
  saved before 132 on a slide that shows a failed diagram no longer show:
  their fingerprint held the diagnostic's text, which `src/annotate/markKeys.ts`
  now leaves out, and marking the slide again replaces them (a one-time loss,
  noted in row 132); Delete saved marks closes an open whiteboard; a held file or
  paste draft gets its alias when it opens, not at its first edit; when the
  old and the new key of a `?src=` document hold more than 500 comments
  together, the move of 120 fails at every open and the old key stays. Marks
  do the same past 105's caps (decision 137). Fixed 2026-12-03: on a layout
  that types `+` or `-` with AltGr the view's zoom keys did nothing, because
  Windows reports AltGr as Ctrl and Alt; a key with the AltGraph state now
  counts as plain. Checked 2026-12-10, not changed: re-attaching comments
  stored under the old `-1` slugs by position is not safe. An empty-slug
  heading added above, or a build before 107 that numbered top-level
  headings only, puts such a comment on the wrong heading, where today it
  lists as orphaned and nothing is lost (row 96 refuses the same kind of
  guess). Decided by the lead, 2026-12-23: they are not re-attached, and such
  an orphan reads "A heading without letters or digits" instead of
  "Heading #-1".

Still owed, by hand: the new features on a Mac trackpad, an iPhone and an
iPad (focus views and their pan and zoom, the tour, the whiteboard and stylus,
the countdown on a phone, saved marks, comments), with findings written here.

### 3. The next feature round

Every feature ranked in [`docs/feature-gaps.md`](./docs/feature-gaps.md)
for the last round is built. On 2026-11-16 the owner picked three for the next
round, from that file's candidates; none is urgent. Items 1, 2 and 3 are
built. Each
starts with a decision row (the lead's range, 170 onward), then failing tests,
then code.

1. Done 2026-12-03 (decision 180, the lead's reading; waits for the owner):
   **the overflow check from the command line and CI.** `docwalk-check`, a
   third workspace package in `check/`, renders each file with the app's own
   build in headless Chromium and reports every slide with an overflow note
   and every diagram that could not be drawn, as
   `file:line  kind  <section-id>/<n>  note`; `--format json` and
   `--format github` (annotations) are the machine forms. Exit 0 clean, 1
   findings, 2 a broken run. The document enters as the draft, every request
   to another origin is aborted, and the deck writes each section's source
   line on its slides (`data-line`). Tests: `e2e/check.spec.ts` (7, the built
   bin, Chromium) and `check/src/*.test.ts` (15).
   - Done 2026-12-04 (decisions 188 and 192, on `feat/check-warnings`): a
     note that reports only a diagram too small to read is a warning, listed
     in every form (`severity` in JSON, `::warning` for GitHub) and failing
     the run only with `--strict`; the deck's note names its kinds in
     `data-kinds`. Relative images load from the document's folder, served
     at the page's own path on 127.0.0.1, images only, nothing outside the
     folder. Tests: `e2e/check.spec.ts` (10), `check/src/*.test.ts` (24),
     one in `src/deck/overflowNote.browser.test.ts`.
   - Left open, each the owner's call: publishing `docwalk-check` to npm
     (the tarball is 5.9 MB, since it carries the app's build; decision 188
     says later, with `docwalk-mcp`); a reusable workflow for other
     repositories; a list of accepted findings; the block's own line in
     place of the section's.
   - Not verified: Firefox and WebKit (the check is Chromium only); a
     Playwright older or newer than 1.64.1; Windows and macOS.
2. Done 2026-12-03 (decision 181, the lead's reading; waits for the owner):
   **page numbers, a footer and bookmarks in the PDF export.** Each slide page
   of the print view and the HTML file shows `n / total` as the deck's counter
   writes it: the chosen sections (decision 100) and every page of a split
   section count, whiteboard and notes pages take no number. "Title in footer"
   in the Export menu, off by default, adds the document title at the bottom
   start, set as text. Bookmarks are the browser's to make: Chrome's and Edge's
   print dialog writes none (Chromium's source passes "no outline" there),
   Firefox builds them from headings in its tagged PDF output, WebKit builds
   none. Exports give "· continued" titles, the notes page's title and the
   hidden footnotes label `role="none"`, so an outline lists each section
   once; the HTML file printed by headless Chrome with
   `--generate-pdf-document-outline` carries that outline. Tests: 7 new in
   `src/export/export.browser.test.ts`, 1 in
   `src/export/ExportMenu.browser.test.ts`, 3 in `e2e/export.spec.ts` (the
   outline test runs on Chromium only).
   - The owner's answers (decision 188), built 2026-12-04 (decision 195, the
     lead's reading): "Title in footer" stays off by default and this browser
     remembers it (`localStorage`, never the Markdown); the cover page prints
     no footer and still counts as slide 1, so the next page reads `2 / N`;
     whiteboard pages stay unnumbered. Tests: 1 more in
     `src/export/export.browser.test.ts`, 2 in
     `src/export/ExportMenu.browser.test.ts`, and the footer test in
     `e2e/export.spec.ts` now covers the cover and a reload.
   - Left open, the owner's call: numbers on the PNGs.
   - Not verified: Firefox's outline, which needs its tagged output (on by
     default from Firefox 158, bug 2021819; the test setup has 157, and
     Playwright prints PDFs in Chromium only), and how Firefox reads
     `role="none"` and the hidden print frame (`aria-hidden`, `inert`) when it
     builds that tree; a real print dialog in any engine (the tests stub
     `print()`); Safari.
3. Done 2026-12-03 (decision 183, the lead's reading; waits for the owner):
   **an agenda slide and section progress.** More actions › Show an agenda
   slide (off by default) adds a slide after the cover that lists the deck's
   chosen sections at its top slide level, each a link, addressed
   `Agenda/<n>` and split by item when it is long. Show section progress when
   presenting (on by default) puts "Section 3 of 8" in the presenting bar
   after the counter; it counts sections, not pages. The palette has both
   switches, and both live in `localStorage`. The presenter window builds the
   agenda from the addresses the bridge sends; a follower adds it once the
   presenter's address names it. Tests: `src/sectioning/agenda.test.ts` (15),
   `src/deck/agenda.browser.test.ts` (4), `e2e/agenda.spec.ts` (10, three
   engines).
   - The owner's answers (decision 188): the defaults stay (agenda off, mark
     on), and a follower's agenda lists every section (100's limit,
     accepted). Built 2026-12-04: on a landscape head under 1120 px the bar
     shows "3/8" as a second line under the counter, with the words kept for
     screen readers (decision 194; the bar stays one 68 px row at 1024, 844,
     734 and 667 px on three engines), and the palette's text search leaves
     the agenda page out. Tests: `e2e/agenda.spec.ts` (13), 1 more in
     `src/shell/CommandPalette.browser.test.ts`, 1 in
     `e2e/palette-search.spec.ts`.
   - Not verified: a real phone, tablet or projector; a screen reader (the
     mark is plain text in the bar, read in order after the counter, and
     out of sight on a narrow landscape bar).

4. Done 2026-12-23 (decision 203, the lead's reading; waits for the owner):
   **text beside a diagram.** Pagination sets a page's text and its one
   Mermaid diagram side by side when that saves a page or makes the diagram a
   fifth larger. The grid is an attribute on the slide body, so no block moves
   and every other page keeps its HTML; the presenter window, followers,
   overview and exports arrive at the same layout on their own. A slide's
   fingerprint holds the layout, so marks saved on one column stay away from
   it, and `<section>/<n>` past the last page opens the section's last page.
   In the note's five documents 7 of 41 pages change and 5 diagrams of the 7
   that were too small to read become readable; the sample goes from 52 pages
   to 51. Tests: `src/deck/columns.browser.test.ts` (22, 300 random slides
   among them), `e2e/columns.spec.ts` (8, three engines), one each in
   `e2e/check.spec.ts`, `markKeys.browser.test.ts` and
   `paginate.browser.test.ts`, three in `controller.browser.test.ts`.
   - Fixed on the way: a diagram on a split slide had lost its edges, so its
     tour (109) linked no nodes.
   - Left open: images beside text. A diagram alone on its page: item 6.
   - Not verified: a right-to-left document, a real phone or projector.
   - Speed (43): no difference on the sample at a load average under 4. Both
     budgets were over before this change and still are (the note).
5. Preview 2026-12-24 (decision 213; waits for the owner): **diagram labels in
   the slides' font.** Mermaid measures and draws labels in Inter, so two
   devices with other system fonts get the same boxes and page breaks (9 of 324
   generated sections differed, now 0). Numbers and what gets smaller:
   `docs/research/2026-12-24-diagram-look.md`. Tests:
   `src/deck/diagramFont.browser.test.ts` (28), `e2e/diagram-font.spec.ts` (3,
   three engines).
   - Not verified: a real Mac, Windows or phone, whose Trebuchet MS or Roboto
     this machine lacks; labels in Chinese, Japanese or Korean, which still use
     the device's font.
6. Preview 2026-12-24 (decision 214; waits for the owner): **a diagram that
   ends its page fills it.** It grows into the free height below it, up to
   labels of the slide's text size. Tests: 13 more in
   `src/deck/columns.browser.test.ts`, 1 each in `e2e/columns.spec.ts` and
   `markKeys.browser.test.ts`.

The survey was re-checked on 2026-12-10 (`docs/feature-gaps.md`): every
feature it ranked on 2026-11-06 is built, with the CI check, export page
numbers and the agenda slide. It ranks the open candidates again, two-column
layout first, and adds slide tone, advance debounce and deck cycling. The
owner picks the next round from that list. Found there: Mermaid 12.4.1 fixes
a hang on self-nested containers, and docwalk pins 12.3.0.

## Later

- More locales after Turkish through Weblate; RTL with CSS logical
  properties.
