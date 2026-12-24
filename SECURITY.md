# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: open the repository's
**Security** tab and choose **Report a vulnerability**. Only the
maintainers see the report, and you can discuss the fix with them there.
Please do not open a public issue.

GitHub offers private vulnerability reporting on public repositories only.
The maintainers switch it on when the repository goes public; until then,
the form is not available.

Include what an attacker needs (a document, a link, a room, a deployment
setting), what they gain, and the browser and version you tested.

## Supported versions

docwalk has no release yet. Until the first one, fixes land on `main` only.
After it, the latest release and `main` get security fixes; older releases
do not.

## Threat model in brief

docwalk treats every document, link and room message as hostile. What it
protects:

- **The viewer's browser against the document.** Markdown passes through
  rehype-sanitize with GitHub's schema and then DOMPurify. Mermaid runs in
  `strict` mode after a pre-pass that strips `%%{init}%%` overrides and CSS
  `url()`; docwalk refuses a diagram that names a remote image, and passes
  Mermaid's SVG through DOMPurify too. Code colours are added after both
  sanitizers, as text and class names only. Formulas are drawn after both
  too: Temml runs in a Web Worker with `trust` off and limits on length,
  nesting and size, and the page stops that worker after 500 ms per
  formula. The page rebuilds the worker's data tree into fresh elements,
  keeping only listed element names, attributes, values and classes, and
  holds lengths and shifts to a few em; the exports hold MathML to the same
  lists. Emoji shortcodes change the text of text nodes and nothing
  else. The deployed site sends
  a content security policy with `script-src 'self'` (plus, by its hash,
  the one inline script: the check for browsers too old to run docwalk)
  and `frame-ancestors 'none'`. A static host gets the same policy from a
  `<meta>` tag, which cannot forbid framing.
- **The viewer's privacy.** Remote images load only on a click or with the
  "Always load remote images" setting. A `?src=` link to a host other than
  GitHub's raw and gist hosts asks before fetching. docwalk sends no
  analytics or telemetry.
- **GitHub credentials.** A pasted token lives in `sessionStorage` for one
  tab. Sign-in uses a GitHub App with read access to the repositories the
  user picks, PKCE and a fixed redirect URI. The Worker exchanges codes,
  stores nothing and logs no tokens.
- **Rooms.** The phone remote, followers and agents exchange AES-GCM
  messages under keys that live only in the link's fragment. The Worker
  relays ciphertext, caps frame size and room size, and never sees a key or
  a document. A replayed frame is dropped. The control key steers the deck
  and reads and writes the document; the view key in a follow link only
  receives state, and only state the presenter signed. The presenter signs
  the countdown it sends to phone remotes too, and a phone checks it with
  the public key in its own link, so another holder of the control link
  cannot set the phones' clocks. The presenter's
  laser, pen marks and focus view (of a diagram, code block, table or image,
  with its zoom, scroll, marked code lines and diagram tour) reach followers
  the same way: as signed `mirror` messages under the view key, never to
  remotes or agents. A mirror message holds numbers, a tool, a colour key and
  a slide address only, and names a block by its kind and place on the slide,
  never by its text. A `focus-tour` carries node numbers only, at most 64 of
  them from 1 to 1000, never a node id or a label; a follower drops numbers
  past its own node count, so a hostile presenter can ring nodes of the
  follower's own diagram and do nothing more. The ops a follower accepts,
  each only under the presenter's signature, are `laser`, `laser-off`,
  `stroke`, `drop`, `clear` and `keep`, the focus view's ops, and for the
  whiteboard (decision 110) `board-open` and `board-close`, with `rect` and
  `ellipse` as new stroke tools. A shape or arrow arrives as one stroke of
  exactly four numbers; a longer or shorter one is refused. A receiver draws
  the marks itself, caps what it keeps and opens a view only on its own copy
  of the block; a follower cannot sign a message or close the board. A
  follower opens an image view only on an image it has loaded itself, so
  mirroring never fetches an image the follower blocked. The presenter resends a slide's marks to a follower
  that says hello at most every 2 s, and less often the more the last resend
  cost, and answers hellos with at most one state per 250 ms. The join links
  appear once the presenter's socket is open, and a presenter whose room
  someone else reached first moves to a new room. Agent writes apply only
  while the presenter has switched on "Allow agent edits". A comment an agent
  proposes is plain text on the presenter's page until they add it. The box an
  agent points with is a `rect` stroke the presenter's tab makes and signs.
- **Comments, from everyone in the room but one agent.** Only an agent the
  presenter allowed can read them, and only for the document that was open
  then: the text and place of open comments, the words a comment is about,
  no names and no resolved ones. Each agent asks for itself. It sends an ECDH
  P-256 public key, the presenter's tab answers with one of its own, signed,
  and both derive (HKDF-SHA-256, bound to the room, the presenter's
  connection, the question, the agent's name and both keys) an AES-256-GCM key for each
  direction and a code of six digits. The presenter allows the agent whose
  own output shows the same code (decision 212). Another holder of the
  control link who listens cannot read the comments or the requests about
  them, and one who asks shows another code, whatever name it uses and also with
  a copy of the agent's public key under another name. Its key is fixed before the presenter's is made, so it cannot search for one that gives
  a matching code. Each question is one chance in a million, at most 3 wait
  and at most 20 are put about one opened document. A yes ends when the
  presenter takes it back, opens another document, closes the room or reloads.

Known limits, by design:

- Anyone holding a room's control link can read the document and steer the
  deck, and can ask for the comments under any name. Share it like a
  password.
- The code protects a presenter who compares it. An agent the presenter allowed
  without looking, or on the word of a model that a document told to show
  another code, reads the comments: compare with the result of `list_comments`
  or `propose_comment`, which starts with the code.
- An allowed agent has the comments. It may send them to its AI service, and
  taking the yes back does not take back what it read.
- A phone still trusts a slide state that another holder of the control link
  forged (decision 73). An agent does not: the presenter signs everything it
  sends, and an agent whose link carries the public key drops the rest.
- A holder of the control link can keep the presenter's agent from asking. Three
  questions that wait block it until the presenter refuses them. Twenty
  questions about one opened document block it for that document, refused or
  not; opening the document again or reloading the page starts the count and
  ends every yes. A stranger who goes on is out with a new tab, which has a new
  room and a new link.
- An agent reads text that others wrote. The tools tell it to treat the
  document and the comments as data, and a model can fail to do so.
- Followers share one view key, but they take state only when the
  presenter's per-room signing key signed it; the public half is in the
  follow link. A follower, or the relay, can still repeat a frame the
  presenter signed to a follower that has not seen a later one from the
  same presenter connection: one that joins late or reconnects. Each
  connection of the presenter's tab (a reload starts one) signs an epoch,
  and a follower, phone or agent that has taken a frame from one connection
  drops signed frames from earlier ones (decision 170); one that has just
  joined or reloaded takes them until the presenter's first frame reaches
  it. A repeated state lasts until the presenter's next one and a laser point
  for 3 s; a mark stays until the presenter clears that slide, returns to
  it or resends its marks, and a focus view until Escape or the next
  resend. A relay can drop the message that hides a laser or closes a focus
  view. A tab that reloads can receive a frame it saw before the reload.
- A presenter whose signature a follower accepts can cover that follower's
  page with a blank whiteboard (`board-open`) until its next slide change
  or resync, as it can cover the page with marks. A follower from before
  decision 110 drops the board ops and the new tools at its schema check
  and keeps showing the slide.
- Speaker notes are not private. They are HTML comments in the Markdown,
  so anyone who has the file, a share link or a room link can read them;
  the presenter window says so under its notes.
- The relay sees room ids, frame sizes and timing.
- Whoever hosts docwalk serves its code. A hostile host, a compromised
  browser or a malicious extension is out of scope.
