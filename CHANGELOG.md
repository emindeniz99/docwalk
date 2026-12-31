# Changelog

All notable changes to docwalk. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org).

The first entry is the first public release. The commit history before it
records development: renames, internal refactors and reverted experiments.
None of it describes a change that a user of a release has to migrate from.

## [Unreleased]

The first release.

### Added

- Slides from an unmodified GitHub Markdown file: the slide level comes from
  Pandoc's rule or your choice, a lone H1 becomes the cover, and slides are
  addressed by section (`<section-id>/<n>`) so links survive edits.
- YAML front matter (`---`, `status: accepted`, `---` at the top of a file)
  shows as a table in the document view and on the map, as on GitHub, and
  makes no slide. Its `title` names a document without an H1. A value that is
  a web address is a link.
- Semantic pagination: an overflowing slide splits at sub-headings, then at
  paragraphs, list items and table rows, with "· continued" titles and
  repeated table headers. Code blocks, diagrams and images stay whole, and
  one taller than a slide gets a visible note. A picture that is all a slide
  holds is enlarged to the free space, up to twice its size.
- Mermaid diagrams in strict mode, fitted from their viewBox, with diagram
  focus: zoom, pan, pen and laser. Labels that Mermaid writes as HTML show
  as SVG text, and a formula in a label shows its source. A diagram with an
  image in it shows a note and its source. A diagram with `click` or `link`
  lines has a Links button in its focus view that lists each node's address.
  The note about a diagram too small to read counts labels that were shrunk to
  fit their box.
- An editor view with live preview, outline, command palette and slide
  overview; a GitHub-style document view; presentation mode.
- A map view: the whole document on one canvas you zoom and pan, one frame per
  section in a column, with arrow keys to go from frame to frame. Arrange
  frames lets you move them by drag or arrow key; this browser keeps the
  layout, and Reset layout undoes it. Present the map shows it full screen,
  and the phone remote and followers go from frame to frame with it.
- A presenter window on the same machine; a phone remote and follow-along
  links through end-to-end encrypted rooms on the Cloudflare Worker. A
  follow screen fills the screen like the presenter's, with its status in a
  bar that hides when idle and stays while the connection is down.
- Export to PDF, a single self-contained HTML file, PowerPoint and PNG images.
  On a stalled connection an export waits 5 s for a font or an image, goes on
  without it and says so. The HTML file, PowerPoint and PNG images carry
  the pictures the slides show, an HTML file up to 25 MB of them. A remote one
  is in it once you have loaded it and if its host lets the page read it. A
  note says when one is left out, and the HTML file does not name the host of a
  picture you did not load.
- Ctrl+P (⌘P on a Mac) on the slides, the editor and the map prints the slides,
  as Export › Print or save as PDF does. The command palette lists that command
  with the key.
- Export › Slide numbers on PNG images writes `n / total` on each image. It
  is off by default. Cancel stops a PNG export, and no image is saved then:
  they download together once all are drawn.
- An image that does not answer holds the slides for 5 s at most. Its place
  says "Loading image…", and the pages are cut again once it comes.
- Speaker notes: the HTML comments of a section show under the current
  slide in the presenter window, as plain text, on every page of the
  section. Comments that address a tool (`prettier-ignore`,
  `markdownlint-…`, `eslint-…`, `textlint-…`, `cspell:…`, `toc`) are
  skipped. GitHub hides comments, so the file reads the same there.
  Comments above the first heading open no slide; their notes go to the
  first one. A heading above the slide level with nothing but notes under it
  opens none either; its notes go to the next slide.
- Saved marks: pen and arrow marks stay in this browser per document and
  come back when you reopen it, on slides whose text has not changed. The
  PDF, HTML, PowerPoint and PNG exports draw them unless you untick
  Export › Include marks; More actions › Delete saved marks removes them
  after a confirmation. They follow a workspace file you rename or move in
  docwalk, and go when you delete it.
- Math and emoji shortcodes as GitHub renders them: `$…$`, ``$`…`$``,
  `$$…$$`, ` ```math ` fences and `:rocket:`. Formulas are drawn as MathML
  in a worker that stops after 500 ms, and a dollar amount such as
  `$5 and $10` stays text.
- A whiteboard for each section (W, the annotation toolbar or the palette)
  with its own marks, shown to followers and in the presenter window, saved
  with your marks and printed as a page after its section. Rectangle (R)
  and ellipse (C) tools. A stylus draws on the slide without choosing a
  tool; once a pen has touched the screen, fingers change slides. More
  actions › Stylus draws, fingers change slides turns it off.
- A highlighter (H): a wide, see-through stroke in the pen colours that
  leaves the text under it readable, and a straight line (S). Followers and
  the presenter window see both; docwalk saves and exports them with your
  other marks. On a phone the shapes, the whiteboard and Clear marks now
  wait in More tools in the edit preview too.
- Export › Print with speaker notes prints each chosen section's notes on a
  page after its last slide. The HTML file and PNG images never carry notes.
- Export › Download PowerPoint, also in the command palette: one `.pptx`
  made in the browser, with a full-slide picture per slide and the slide's
  title for PowerPoint's outline and screen readers. The text on a slide
  cannot be edited. While the document has notes, Download PowerPoint with
  speaker notes puts them in the notes pane, on each slide of a split
  section. Cancel export stops a long one. LibreOffice opens the file too; it
  used to refuse it.
- A diagram tour: in a diagram's focus view, press T or Tour to step
  through a flowchart, class, state or ER diagram node by node along its
  edges. Nodes and edges off the path fade, and a status line names what the
  current node links to. Followers see the same path.
- A countdown in the presenter window: enter a target in minutes, pause and
  reset it, and read the time left, which goes below zero once you run over,
  with a label and an icon as well as colour. A pacing bar sets the share of
  time used against the share of slides done and says whether you are ahead,
  on pace or behind. The countdown survives a reload of the window. The
  phone remote shows it too, read-only: time left or over, Paused, and the
  verdict in words. Followers do not get it.
- Search in the command palette reads slide text as well as titles. A word
  in a slide's body lists that slide under "In slide text" with a snippet and
  the match marked, and choosing it opens the page that holds the words.
  Code blocks are searched; diagrams and speaker notes are not.
- The screen stays awake while you present and while the presenter window is
  open, where the browser supports the Screen Wake Lock API.
- A slide tone for blind and low-vision presenters: with More actions › Play
  a tone on each slide change, or Slide tone in the palette, each slide you
  move to while presenting plays a soft tone that rises through the deck.
  Off by default; followers hear it only if they turn it on themselves. While
  you present the map, it plays on each change of frame.
- Dark slides for a dim room: with More actions › Dark slides when presenting,
  or Dark slides in the palette, presented slides, the presented map and
  follow screens show light text on black, with pictures in their own colours.
  Off by default; each follower decides for their own screen.
- A fade between slides: with More actions › Fade between slides when
  presenting, or Slide fade in the palette, each new slide fades in. Off by
  default, and off while the system asks for reduced motion.
- Loop the deck, for a screen in a lobby: with More actions › Loop the deck,
  or Loop the deck in the palette, going forward from the last slide shows
  the first. Off by default, and kept in the address as `?loop=on`. Going
  back from the first slide stays there. The presenter window offers the
  first slide after the last.
- Advance on a timer, for a screen that runs unattended: with More actions ›
  Advance slides, or in the palette, each presented slide stays 10, 20, 30 or
  60 seconds. The address keeps it as `?advance=<seconds>`, from 5 to 600.
  Pause in the presenting bar holds it. Off by default.
- A dropped zip file is imported, as "Import zip…" in the Files menu does.
  While you present, a notice names that menu item instead.
- A phone remote joined with a link from an older docwalk says why it shows no
  countdown.
- While you present slides or the map, a mouse cursor that stays still for
  three seconds disappears, on follow screens too; move the mouse and it is
  back.
- On the map, the phone remote's laser pad points at the presenter's map. A map
  layout you arranged follows its workspace file through a rename or move, and
  goes when you delete the file.
- Inputs: paste, file drop, `?src=` links, `?repo=&path=` links, pasted
  fine-grained tokens and GitHub App sign-in.
- Share links with the document compressed into the URL fragment.
- GitHub alerts, footnotes, raw HTML under GitHub's sanitizer schema and
  GitHub-compatible heading anchors, including headings inside quotes,
  alerts and list items. A split slide shows each footnote on the page that
  cites it.
- A focus view for code blocks, tables and images, reusing the diagram's:
  a click or Enter opens it, Escape closes it, and focus returns to the
  block. Code and tables scroll and zoom their type, so a table wider than
  the slide can be read whole; in code you can click lines to mark them and
  clear the marks. The lines are numbered there and nowhere else; a number
  stays in view while a long line scrolls sideways and never enters a copy.
  Images open only once loaded, so the click-to-load gate
  for remote images is unchanged. While a view is open, O, the pen letters
  and the arrow keys do nothing outside it.
- Followers see what the presenter points at and draws: the laser (the
  presenter's own and a phone's), pen and arrow strokes with erase, undo,
  redo and clear, each slide's marks, and the diagram focus view with its
  zoom and pan, and the code, table and image focus views with their zoom,
  scroll and marked code lines. They travel in the room's encrypted messages, signed by the
  presenter, so another follower cannot put anything on your screen, and
  marks sit at the same place of the slide on any screen size. A follower
  who joins late or reconnects gets the slide's marks again. The presenter
  window shows the laser and marks over its current slide, with or without
  the Worker. A resync no longer
  clears a follower's marks first, a follower who joins during a stroke no
  longer cuts it, and resyncs slow down when they cost more, so a burst of
  followers cannot flood the presenter's connection.
- Task list items (`- [x]`, `- [ ]`) show their state as read-only boxes on
  slides, in document view, in the presenter's previews and in the HTML, PNG
  and print exports. A tick, not a colour, marks a done item, and a screen
  reader hears "Task done" or "Task not done". An `<input>` or `<form>` in
  the document is still removed.
- Choose which sections to present from the sidebar, the command palette
  or More actions. The link keeps the choice as `?sections=<id>,<id>`, and
  the deck, outline, palette, overview, presenter list and exports hold the
  chosen sections only; document mode and the editor keep the whole file.
  With sections chosen, the Share dialog has "Only the chosen sections", which
  puts them in the share link. The link still gives the whole document.
- Code blocks coloured by language in 24 grammars, light and dark, loaded
  only for the languages a document uses. A grammar that loads late colours
  its blocks in place, also in an open slide overview, an open code view and
  the presenter window's previews. Markdown bold and italic in a code block
  take the function colour.
- Monaco as an optional desktop editor beside CodeMirror. A switch of
  editor keeps the cursor line, the command palette offers the other
  editor, a pick in one tab applies in the others, a list item's indented
  paragraphs are coloured as text, and Monaco's own panels are Turkish for
  Turkish viewers.
- Canvas mode: a Mermaid diagram as an editable Excalidraw sketch, kept in
  the browser and exported as `.excalidraw`, PNG or SVG. The sketch menu and
  zoom buttons have names, the Library no longer links to excalidraw.com, a
  Saved sketches panel deletes stored sketches, and full storage or a missing
  `crypto.subtle` is reported as such.
- Comments on headings, diagram nodes and selected words, carried in share
  links and exported as `<name>.comments.json` sidecars. Select words on a
  slide or in the document view and press Comment (or Ctrl/⌘+Alt+M); the
  words stay marked, a click on them opens the comment, and words that are
  edited away leave it orphaned rather than on other words. Count markers sit beside
  commented headings on the slide itself; a deleted comment stays deleted
  when an older link, sidecar or tab is imported; node comments follow
  their diagram when diagrams are reordered; a new comment can carry a
  display name, kept in this browser.
- A browser workspace (files, folders, templates, zip import and export)
  and, in Chromium, local folders that reload on change and save on request.
  The workspace follows edits from another tab and asks before it writes over
  a file another tab changed or deleted. Save refuses to write over a local
  file it cannot read, and the zip export refuses to leave out files past the
  listing cap.
- "Open files as one deck" in a folder's menu, the Files menu and the
  palette presents the Markdown files of one folder together, a README first
  and then in the list's order, without subfolders. Each file opens with its
  title and without its front matter, links between the files go to their slides, and what one file
  defines or leaves open does not reach the next. The deck follows its files,
  and a file that comes or goes leaves the slide on screen, marks and shared
  links where they are. A follow screen and a share link show the folder's name
  as the title. A file that cannot be read is left out and named. The
  deck is read-only: comments are off, marks last until you leave it and stay
  out of exports, and a press on a file in the source pane opens it.
- `docwalk-check`, a command that fails a pull request when a slide of a
  Markdown file does not fit or a diagram cannot be drawn. It names the line of
  the block that causes a finding. `--write-accept <file>` lists what a run
  finds, `--accept <file>` lets those findings pass, and the check reports an
  entry that no longer occurs as stale.
- `docwalk-mcp`, a local MCP server through which a coding agent reads the
  presenter's document, moves the deck and, when allowed, edits it.
- English and Turkish UI.
- An installable app that presents offline after one visit and asks before
  updating. Installed in Chromium on the desktop, it opens Markdown files
  from the file manager; it checks for a new version once an hour while open
  and visible, and F6 reaches the update prompt.
- Static self-hosting on any host, and full mode on Cloudflare with your
  own GitHub App.

### Fixed

- A section chosen in the outline right after an edit stays on screen. The
  outline stood empty while the slides were rebuilt, so a click there was
  lost, and the preview then went back to the section of the cursor.
- A link that opens the document view or the map no longer shows an error in
  place of a Git graph or an architecture diagram, and no diagram takes the
  title or the nodes of another. A diagram that never finishes gives way to
  the others after 20 seconds and says so.
- Editing a long document no longer fills the tab's memory. Each pause in
  typing left the previous slides behind; after 50 of them a document with
  30 diagrams held 562,000 page elements, and now holds 24,000.
- Saving a workspace file keeps its Windows line endings and byte order
  mark. One typed letter used to change every line of such a file.
- What you type into a file of the browser workspace in the last half second
  before a reload or a closed tab is kept. It comes back in the file, or in
  a new file beside it when another tab changed the file in between.
- Each text you paste and each file or link you edit is kept as a draft of
  its own. Drafts in the sidebar lists them with title and time, opens one and
  deletes one. There used to be one place for all of them: while it held an
  earlier draft, or another tab's text, what you typed was saved nowhere.
- Pasting over a whole draft starts a new one and keeps the old text. An
  agent that rewrites the whole document again and again keeps one draft,
  beside the one with your text.
- The header says "saved in this browser" only while that is true. When the
  browser's storage is full or blocked, docwalk says so and asks before the
  text would be lost.
- Undo still works after a look at the document view, the map or the slides,
  in both editors.
- A long address or identifier breaks at the end of the line on slides, on
  the map and in the document view. It used to run off the page. Tables keep
  their words whole.
- A black screen (B or .) stays black when the file changes on disk or an
  agent writes. The slide used to come back on the wall.
- Enter in the command palette opens the highlighted result even when the
  slides were rebuilt since you typed. It used to do nothing until an arrow
  key was pressed.
- With forced colours (Windows high contrast) the three pen colours show
  again.
- Exported files keep İ and the vowel signs of scripts such as Hindi and
  Thai in their names: "İstanbul" is `istanbul`, and was `i-stanbul`.
- A clicker's Page Up, Page Down and black-screen keys work while you present
  wherever focus is: after a click on a tool in the bar, and after a diagram
  or a code block closes its full-screen view.
- Coming back to docwalk's browser tab leaves the caret in the editor and the
  keys with the deck. Focus used to be taken away on each return, and what you
  typed next was lost.
- Opening a file keeps an earlier file that you had edited in docwalk. The
  next file used to take its place in the saved draft, and the edits, which
  the file on disk never had, were gone. The list of drafts brings them back.
- Edits of a document you opened from a link are there after a reload. The
  header said they were saved, but the address still named the link, and the
  link's own text came back.
- A document with a long title no longer pushes the header's buttons off a
  phone's screen.
- F puts the whole page in full screen, not the slides alone: the palette, the
  tools and Exit stay visible. `?`, F1 and G no longer open pages of the slide
  library's own over a talk.
- A table wider than the slide splits by its height and no longer into one
  slide per row, and a list with one long address stays on one slide.
- A document opens on its first slide. The preview kept following the line the
  cursor had in the document before it, and opened the next one in the middle.
- On a phone a swipe over the slide's text, code or diagram turns the slide.
  Only a swipe beside the slide did. Code and tables too wide for the slide
  scroll under the finger as before.
- Pointing with the laser by finger no longer turns the slide.
- A comment on selected words is about the words selected when you press the
  button. Pressed at once after a new selection, it took the words before.
- On a laptop-sized window Present no longer stands alone on a second row of the
  header. At 1440 px everything fits one row, in Turkish too.
- A setting that is on shows one tick in the More and Export menus, not two,
  and keeps its own icon.
- A web page that opened docwalk can no longer steer the slides or make them
  load an image from its own server. The slide library took such commands from
  any page.
- A link to a file beside the document (`[notes](notes.md)`) no longer ends
  the talk. A click opened docwalk again on the sample; now the link shows its
  words, with the address in a tooltip.
- A follow screen stays on the presenter's slide. Its arrows, the arrow keys, a
  swipe beside the slide, the progress line and links between sections moved
  that screen alone.
- The full-screen view of a diagram on a follow screen has no Sketch button.
  It closed the view and did nothing.
- In a window 641 to 768 px wide the header shows all of its actions: the
  Map choice was cut off, in Turkish and in English, and the last buttons
  stood past the window's edge, as they did at 320 px.
- An SVG that has a shape but no size, as many drawing tools write it, no
  longer hides the text below it. It fills the slide's width and was measured
  at 300 by 150 pixels, so the rest ran off the slide with no note.
- A picture wider than the slide or the document's column is scaled to it, as
  on GitHub, in tables too. A large screenshot was cut off at the slide's edge
  and widened the document's page.
- A link to another site opens in a new tab. A click during a talk used to
  replace docwalk, and the talk with it.
- The presenter window no longer shows a new note beside the old slide.
- The presenting bar hides again while a notice about a new version waits.
- A frame of the map without a heading has a name for screen readers.
- A sketch converted before its font arrived is measured again when the font
  comes, unless you have edited it.
- PNG images and PowerPoint slides show the alt text of a picture that is
  not there. A remote picture you had not loaded left an empty box, a broken
  one left nothing.
- Arabic and Hebrew paragraphs, headings, lists, table cells and section names
  run from right to left. A sentence with an English word, a number or code in
  it showed its parts in the wrong order. Both editors set each line of the
  source in the direction of its own text. Code stays left to right.
- A wide formula inside right-to-left text gets its overflow note and scrolls.
  Part of it was cut off.
- A table column's alignment applies to its header cell on a slide too.
- Undoing an agent's change takes back the agent's change alone. In Monaco
  it took what you had typed before it as well, and in CodeMirror when the
  change came within half a second, in the same place.
- A file dropped on the source editor opens and leaves the text there alone.
  The editor typed the file's contents, a picture's included, into the
  document on screen before the file opened.
- Printing the document view with the browser (Ctrl+P) gives the whole
  document in the light colours. It printed the window: one page, cut off
  where the screen ended.
- A file dropped on a sketch stays in the sketch. A picture also raised
  "Choose a .md…" on the page behind it, and a Markdown file replaced the
  document there.
- "Back to top" and other links to no heading leave the address alone in the
  document view and on the map. They replaced a shared document in it, so a
  reload showed the sample.
- A remote picture you load with a click stays loaded until you reload the page,
  and docwalk cuts its slide's pages again around the picture's size. The next
  edit used to block it again, and the text below it went out of sight without
  a note.
- The presenter window shows the nearest page of a section when the audience's
  slides are cut differently. It said "No preview".
- Loading a remote picture with the keyboard keeps the keyboard's place on
  it. Focus used to fall back to the page.
- A remote picture with an `http:` address shows its alt text and no "Load
  image" button. The button did nothing, since docwalk loads pictures over
  https alone.
- Monaco's right-click menu has a background and the theme's colours. It was
  black words over the text, unreadable in the dark theme.
- Ctrl+K (⌘K) opens the command palette from Monaco. Monaco waited for a
  second key and swallowed the next letter you typed.
- On a phone a swipe that starts on the slide's arrow turns one slide. It
  turned two, so a thumb at the corner skipped one.
- Enter in the command palette works when the mouse rests over the list. For
  "map" from the editor, say, it did nothing in Chromium and Firefox.
- A diagram's focus view closes when the slide changes, on the presenter's
  screen and on followers'. A phone remote used to turn the slide behind it.
- A link you follow right after an edit opens its slide. The preview went back
  to the editor's cursor.
- A section address typed by hand moves the map when the deck is already on that
  section.
- Zooming out past the map's column centres it.
- With a choice of sections, followers stay on the frame of a section left out
  while the presenter's map reloads.
- In a folder deck, files whose names differ only in how Unicode writes an accent
  get addresses of their own, and a long file name with a long heading no longer
  makes a link that opens the first slide.
- A screen reader on a Mac hears "Command" in shortcut hints. It heard the letter
  alone.
