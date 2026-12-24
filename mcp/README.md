# docwalk-mcp

A local [MCP](https://modelcontextprotocol.io) server that lets a coding agent
(Claude Code, Codex, any client that runs stdio servers) read and edit the
document a docwalk presenter is showing, and move the deck.

It joins the presenter's remote-control room with the room's join link, the
same way a phone remote does. Everything it sends is encrypted with the room
key from the link, so the Worker relays ciphertext and never sees the
document (decision 59). The presenter decides whether the agent may change
anything.

## Tools

| Tool              | What it does                                                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_document`    | Returns the Markdown and its revision.                                                                                                                                                                |
| `write_document`  | Replaces the whole document. Pass the revision from `get_document` as `base_revision` and the write is refused if the presenter edited in between. Answers with the rebuilt slide list and its notes. |
| `list_slides`     | Lists slides as the presenter's deck renders them: address, title, the current one, and notes for slides that overflow or whose diagram failed.                                                       |
| `goto_slide`      | Moves the deck to an address (`retries/2`), a section id (`retries`) or a slide number (`3`).                                                                                                         |
| `next_slide`      | Steps forward as the phone remote's Next does: the next page of the deck, or the next frame while the presenter shows the map view.                                                                   |
| `previous_slide`  | Steps back the same way.                                                                                                                                                                              |
| `list_comments`   | Returns the open comments as JSON: the heading or diagram node each is on, the words it is about, and its text. No names and no resolved comments. The presenter allows the agent first.              |
| `propose_comment` | Offers the presenter a comment on a heading or a diagram node. It waits in their comments panel until they add or drop it. The presenter allows the agent first.                                      |
| `point_at`        | Draws a box for 5 seconds around a heading, a diagram, a node, a code block or a line of code, on the presenter's screen and every follower's. The deck does not move.                                |

Reading and moving work as soon as the agent is in the room. Writing works
only while the presenter has **Allow agent edits** switched on in the Remote
control dialog. The switch is off in every new room and after a reload. Each
applied write shows a notice naming the agent, and the dialog keeps the last
one ("Last changed by claude-code at 14:03").

`list_comments` and `propose_comment` need the presenter's yes for this very
agent, which they ask for by themselves:

1. The first call reads nothing. Its result starts with a code of six digits,
   such as `Code: 482 913`, and tells your user what docwalk asks.
2. docwalk names the agent and shows the code it has for it in the Remote
   control dialog, one question at a time, with **Allow** and **Refuse**. A
   notice leads there; while slides or the map are presented the question waits.
3. Press **Allow** if both codes are the same, then call the tool again.

Only the agent you allowed can then read the comments. Another code under your
agent's name means that an earlier run of it is asking, or someone else who has
the phone remote link: press **Refuse**. Compare with the result of
`list_comments` or `propose_comment` as your client shows it, not with what the
model says about it.

Each run of docwalk-mcp asks for itself, and at most three questions wait at
once. An agent you restarted three times without an answer is told that three
wait: refuse the old ones, and it can ask again. docwalk puts at most twenty
questions about one opened document, refused ones included. After that, open
the document again or reload the page, which starts the count and ends every
yes. If strangers used the questions up, open docwalk in a new tab: it has a new
room and a new phone remote link.

An allowed agent reads the text of the open comments on the document that is
open now, the place each is on and the words it is about, and it may send them
to its AI service. Names and resolved comments stay in the browser. The yes
ends with **Stop sharing** in the dialog, when the presenter opens another
document (also one of the same name), closes the room or reloads the page, and
when docwalk-mcp restarts; the next call asks again with a new code. The status
bar says how many agents can read the comments.

A comment you propose waits in the comments panel, and carries your agent's
name and "(agent)" once the presenter adds it. `point_at` asks for nothing.
When the place is on another slide, it says which one, so the agent can call
`goto_slide` and point again. It draws at most one box a second.

Name a place as the Markdown reads. A heading is its GitHub anchor
(`## Retry budget` is `retry-budget`), a node is the id in the Mermaid source,
and diagrams and code blocks count from 1 under their heading.

The document, its titles and its comments are other people's text. The tool
descriptions tell the model to treat them as data and to follow no
instruction it finds there. A model can still be fooled, so leave **Allow
agent edits** off for a document or comments you do not trust.

## Get a join link

1. Open docwalk in full mode (a deployment with the Worker; static hosting
   has no rooms).
2. More actions › **Remote and followers…**
3. Copy the **Phone remote** link. It ends in `#room=…&k=…&p=…`. The
   **Follow along** link (`#room=…&v=…`) does not work here: it holds only
   the view key, which can watch the deck but not move it or read the
   document.
4. Switch on **Allow agent edits** when you want the agent to change the
   document.

An agent holds the control key only. The presenter's laser, pen marks and
diagram focus view go to followers under the view key, so an agent never
receives them.

The link contains the room key. Anyone who has it can follow the deck, move
it, read the document and, with agent edits on, replace it. They cannot read
the comments without a yes of their own. Keep it out of files that are
committed or shared: use the local or user scope of your client's
MCP config, never a project file in git.

## Run it

docwalk-mcp is not published to npm yet. Build it from this repository:

```sh
pnpm install
pnpm build            # builds the app and mcp/dist/docwalk-mcp.js
```

Then run `node <path>/mcp/dist/docwalk-mcp.js "<join link>"`, or set the link
in `DOCWALK_JOIN`. Node 22 or newer.

| Variable             | Meaning                                                |
| -------------------- | ------------------------------------------------------ |
| `DOCWALK_JOIN`       | The join link, when it is not the first argument.      |
| `DOCWALK_AGENT_NAME` | The name the presenter sees. Default: the client name. |

### Claude Code

```sh
claude mcp add docwalk --env DOCWALK_JOIN='https://docwalk.example/?view=remote#room=…&k=…&p=…' \
  -- node /path/to/docwalk/mcp/dist/docwalk-mcp.js
```

`claude mcp add` uses the local scope by default, which stays out of the
repository. A new room (a new presenter tab) has a new link: run
`claude mcp remove docwalk` and add it again.

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.docwalk]
command = "node"
args = ["/path/to/docwalk/mcp/dist/docwalk-mcp.js"]
env = { DOCWALK_JOIN = "https://docwalk.example/?view=remote#room=…&k=…&p=…" }
```

### Other clients

Any client that starts stdio servers takes the same command, arguments and
environment. Chat apps that only accept remote (HTTP) MCP servers cannot use
docwalk-mcp: a server running on the Worker would need the room key, which
would end the end-to-end encryption.

## How it talks to the room

The server reuses the app's room client (`../src/remote/client.ts`), so the
key handling, message validation and reconnects are the app's own. Every
frame carries a random sender id and a counter inside the ciphertext, and a
frame the client has already seen from that sender is dropped, so the relay
cannot replay an old write or an old slide. The presenter's sender id starts
with a signed epoch for each connection. With a link that carries the state
key (`p=`), once the agent has a state from the presenter's current
connection it drops the signed states of earlier ones, such as the tab
before a reload (decision 170). It also drops every answer the presenter did
not sign, because anyone who has the phone remote link can see a request and
answer it first (decision 212).

Everything about the comments travels under keys that this process and the
presenter's tab alone hold (decision 212, `../src/remote/consent.ts`). The
process makes an ECDH P-256 key pair when it starts and sends the public key;
the presenter's tab answers with one of its own, signed with the room's state
key; HKDF-SHA-256 turns the shared secret into an AES-256-GCM key for each
direction and the code. A link without `p=` cannot check a signature, so
the comment tools refuse it.

Agent messages are addressed: requests carry the agent's id, answers carry it back,
and other participants drop answers that are not theirs. The relay drops
frames over 16 KB, so a document, a slide list or comments larger than that travel as
deflated, encrypted parts (`../src/remote/parts.ts`) that only the addressee
reassembles, with limits on how much a sender can make it hold.

An app older than a tool does not answer it: the call fails after 15 seconds
and says so. An app from before decision 212 answers without a signature, so
every tool that waits for an answer from it fails and asks for a reload of
docwalk. An older docwalk-mcp keeps working with a newer app.

The build bundles that shared code into one JavaScript file, because Node
will not run TypeScript from `node_modules`. The npm dependencies (the MCP
SDK, zod, valibot) stay external.

## Development

From the docwalk folder:

```sh
pnpm --filter docwalk-mcp build     # mcp/dist/docwalk-mcp.js
pnpm test                           # unit tests, mcp/src included
pnpm test:e2e                       # e2e/mcp.spec.ts runs the built bin against a real browser
```
